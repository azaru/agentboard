import { createHash } from 'node:crypto';
import {
  basicJsonHeaders,
  credentialString,
  normalizeAtlassianBaseUrl,
} from '@agentboard/adapter-kit';
import {
  ConflictError,
  ValidationError,
} from '@agentboard/core';
import {
  JiraAdfDocumentSchema,
  JiraIssueIdentitySchema,
  JiraIssueLocatorSchema,
  JiraIssuePatchSchema,
  JiraIssueRevisionSchema,
  JiraIssueSnapshotSchema,
  JsonValueSchema,
} from '@agentboard/contracts';
import type {
  JiraAdfDocument,
  JiraIssueFields,
  JiraIssueIdentity,
  JiraIssueLocator,
  JiraIssuePatch,
  JiraIssueRevision,
  JiraIssueSnapshot,
} from '@agentboard/contracts';

export type { JiraIssueLocator } from '@agentboard/contracts';

export type JiraCredentials = Record<string, unknown>;

export interface ReadJiraIssueSnapshotInput {
  locator: JiraIssueLocator;
  credentials: JiraCredentials;
}

export interface UpsertJiraWorkspaceLinkInput {
  identity: JiraIssueIdentity;
  credentials: JiraCredentials;
  sessionId: string;
  workspaceUrl: string;
}

export interface ApplyJiraIssuePatchInput {
  identity: JiraIssueIdentity;
  credentials: JiraCredentials;
  expectedRevision: JiraIssueRevision;
  patch: JiraIssuePatch;
}

export interface JiraWorkspaceLinkResult {
  globalId: string;
  workspaceUrl: string;
}

export type ApplyJiraIssuePatchResult =
  | { outcome: 'applied'; snapshot: JiraIssueSnapshot }
  | { outcome: 'already_applied'; snapshot: JiraIssueSnapshot };

export type JiraProviderAction = 'read' | 'link' | 'update';

/** A Jira transport or HTTP failure with safe retry classification. */
export class JiraProviderError extends Error {
  constructor(
    public readonly action: JiraProviderAction,
    public readonly status: number | null,
  ) {
    super(status === null
      ? `jira issue ${action} failed to reach the provider`
      : `jira issue ${action} failed with HTTP ${status}`);
    this.name = 'JiraProviderError';
    this.retryable = status === null || status === 429 || (status >= 500 && status <= 599);
  }

  public readonly retryable: boolean;
}

/** A provider revision/hash mismatch that must never be overwritten silently. */
export class JiraIssueRevisionConflictError extends ConflictError {
  constructor(
    message: string,
    public readonly expectedRevision: JiraIssueRevision,
    public readonly actualRevision: JiraIssueRevision,
  ) {
    super(message);
    this.name = 'JiraIssueRevisionConflictError';
  }
}

/**
 * Reads the Jira issue into the canonical read-through DTO.  The issue key,
 * Jira id, project key and site URL are all checked against the requested
 * locator before a snapshot is returned, then returns the provider's complete
 * canonical identity (including Jira's internal issue id).
 */
export async function readJiraIssueSnapshot(
  input: ReadJiraIssueSnapshotInput,
): Promise<JiraIssueSnapshot> {
  const locator = parseIssueLocator(input.locator, 'read');
  const auth = jiraAuth(input.credentials, 'read');
  assertIssueSite(locator, auth.baseUrl, 'read');
  const payload = await requestJson(
    'GET',
    jiraIssueReadUrl(auth.baseUrl, locator.issueKey),
    { headers: basicJsonHeaders(auth.email, auth.apiToken) },
    'read',
  );
  return snapshotFromPayload(locator, payload);
}

/**
 * Creates or updates the one AgentBoard remote link. Jira's remote-link POST
 * is an upsert when the stable globalId is supplied, so retries cannot create
 * a second workspace link. No Jira comment is written by this capability.
 */
export async function upsertJiraWorkspaceLink(
  input: UpsertJiraWorkspaceLinkInput,
): Promise<JiraWorkspaceLinkResult> {
  const identity = parseIssueIdentity(input.identity, 'link');
  const auth = jiraAuth(input.credentials, 'link');
  assertIssueSite(identity, auth.baseUrl, 'link');
  const workspaceUrl = validateWorkspaceUrl(input.workspaceUrl);
  await readJiraIssueSnapshot({ locator: locatorFromIdentity(identity), credentials: input.credentials });

  const globalId = jiraWorkspaceRemoteLinkGlobalId(input.sessionId, workspaceUrl);
  const response = await requestResponse(
    'POST',
    jiraRemoteLinkUrl(auth.baseUrl, identity.issueKey),
    {
      headers: basicJsonHeaders(auth.email, auth.apiToken, {
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({
        globalId,
        application: {
          type: 'com.agentboard',
          name: 'AgentBoard',
        },
        relationship: 'AgentBoard workspace',
        object: {
          url: workspaceUrl,
          title: 'AgentBoard workspace',
          summary: `Collaborative workspace for ${identity.issueKey}`,
        },
      }),
    },
    'link',
  );
  if (!response.ok) {
    throwProviderError('link', response.status);
  }

  return { globalId, workspaceUrl };
}

/**
 * Applies only the fields allowed by JiraIssuePatchSchema. The first read is
 * the optimistic-concurrency check. If a retry observes a revision drift but
 * all requested values are already present, it reports already_applied and
 * skips the PUT; otherwise it returns a typed conflict without overwriting.
 */
export async function applyJiraIssuePatch(
  input: ApplyJiraIssuePatchInput,
): Promise<ApplyJiraIssuePatchResult> {
  const identity = parseIssueIdentity(input.identity, 'update');
  const patch = parseIssuePatch(input.patch);
  assertPatchCustomFieldKeys(patch);
  const expectedRevision = parseIssueRevision(input.expectedRevision);
  const current = await readJiraIssueSnapshot({ locator: locatorFromIdentity(identity), credentials: input.credentials });

  if (!sameJiraRevision(current.revision, expectedRevision)) {
    if (patchAlreadyApplied(current.fields, patch)) {
      return { outcome: 'already_applied', snapshot: current };
    }
    throw new JiraIssueRevisionConflictError(
      `jira issue update revision drift for '${identity.issueKey}'`,
      expectedRevision,
      current.revision,
    );
  }

  const auth = jiraAuth(input.credentials, 'update');
  const fields = jiraPatchFields(patch);
  const response = await requestResponse(
    'PUT',
    jiraIssueUpdateUrl(auth.baseUrl, identity.issueKey),
    {
      headers: basicJsonHeaders(auth.email, auth.apiToken, {
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({ fields }),
    },
    'update',
  );
  if (!response.ok) {
    throwProviderError('update', response.status);
  }

  // Jira's successful update response is often 204 and does not contain a
  // revision. A second canonical read is therefore mandatory for success.
  const snapshot = await readJiraIssueSnapshot({ locator: locatorFromIdentity(identity), credentials: input.credentials });
  if (!patchAlreadyApplied(snapshot.fields, patch)) {
    throw new ValidationError(
      `jira issue update did not reflect the requested patch for '${identity.issueKey}'`,
      [`jira issue update did not reflect the requested patch for '${identity.issueKey}'`],
    );
  }
  return { outcome: 'applied', snapshot };
}

/** Deterministic content hash used as the canonical Jira snapshot hash. */
export function computeJiraIssueSnapshotHash(
  input: Pick<JiraIssueSnapshot, 'identity' | 'fields'>,
): string {
  const canonical = {
    identity: input.identity,
    fields: {
      ...input.fields,
      labels: [...input.fields.labels].sort(),
    },
  };
  const digest = createHash('sha256')
    .update(stableJson(canonical))
    .digest('hex');
  return `sha256:${digest}`;
}

/** Stable identity for Jira's remote-link upsert semantics. */
export function jiraWorkspaceRemoteLinkGlobalId(
  sessionId: string,
  workspaceUrl: string,
): string {
  const session = nonEmpty(sessionId, 'link', 'sessionId');
  validateWorkspaceUrl(workspaceUrl);
  const sessionDigest = createHash('sha256').update(session).digest('hex');
  return `agentboard:workspace:${sessionDigest}`;
}

interface JiraAuth {
  baseUrl: string;
  email: string;
  apiToken: string;
}

function jiraAuth(credentials: JiraCredentials, action: 'read' | 'link' | 'update'): JiraAuth {
  const baseUrl = requiredCredential(credentials, 'baseUrl', action);
  const email = requiredCredential(credentials, 'email', action);
  const apiToken = requiredCredential(credentials, 'apiToken', action);
  return {
    // Keep normalization at the boundary and repeat it at every URL build so
    // a pasted /jira/ or /wiki/ path can never leak into REST endpoints.
    baseUrl: normalizeAtlassianBaseUrl(baseUrl),
    email,
    apiToken,
  };
}

function parseIssueIdentity(
  identity: JiraIssueIdentity,
  action: 'read' | 'link' | 'update',
): JiraIssueIdentity {
  try {
    return JiraIssueIdentitySchema.parse(identity);
  } catch {
    throw new ValidationError(
      `jira issue ${action} received an invalid issue identity`,
      [`jira issue ${action} received an invalid issue identity`],
    );
  }
}

function parseIssueLocator(
  locator: JiraIssueLocator,
  action: 'read' | 'link' | 'update',
): JiraIssueLocator {
  try {
    return JiraIssueLocatorSchema.parse(locator);
  } catch {
    throw new ValidationError(
      `jira issue ${action} received an invalid issue locator`,
      [`jira issue ${action} received an invalid issue locator`],
    );
  }
}

function locatorFromIdentity(identity: JiraIssueIdentity): JiraIssueLocator {
  return {
    provider: 'jira',
    siteUrl: identity.siteUrl,
    projectKey: identity.projectKey,
    issueKey: identity.issueKey,
    issueId: identity.issueId,
  };
}

function parseIssuePatch(value: unknown): JiraIssuePatch {
  const parsed = JiraIssuePatchSchema.safeParse(value);
  if (!parsed.success) {
    throw new ValidationError(
      'jira issue update received an invalid patch',
      ['jira issue update received an invalid patch'],
    );
  }
  return parsed.data;
}

function parseIssueRevision(value: unknown): JiraIssueRevision {
  const parsed = JiraIssueRevisionSchema.safeParse(value);
  if (!parsed.success) {
    throw new ValidationError(
      'jira issue update received an invalid expected revision',
      ['jira issue update received an invalid expected revision'],
    );
  }
  return parsed.data;
}

function requiredCredential(
  credentials: JiraCredentials,
  key: string,
  action: 'read' | 'link' | 'update',
): string {
  const value = credentialString(credentials, key);
  if (!value) {
    throw new ValidationError(
      `jira issue ${action} requires credential '${key}'`,
      [`jira issue ${action} requires credential '${key}'`],
    );
  }
  return value;
}

function assertIssueSite(
  identity: Pick<JiraIssueIdentity, 'siteUrl'>,
  normalizedBaseUrl: string,
  action: 'read' | 'link' | 'update',
): void {
  if (normalizeAtlassianBaseUrl(identity.siteUrl) !== normalizedBaseUrl) {
    throw new ValidationError(
      `jira issue ${action} received an issue site mismatch`,
      [`jira issue ${action} received an issue site mismatch`],
    );
  }
}

function jiraIssueReadUrl(baseUrl: string, issueKey: string): string {
  return `${normalizeAtlassianBaseUrl(baseUrl)}/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=*all`;
}

function jiraIssueUpdateUrl(baseUrl: string, issueKey: string): string {
  return `${normalizeAtlassianBaseUrl(baseUrl)}/rest/api/3/issue/${encodeURIComponent(issueKey)}`;
}

function jiraRemoteLinkUrl(baseUrl: string, issueKey: string): string {
  return `${normalizeAtlassianBaseUrl(baseUrl)}/rest/api/3/issue/${encodeURIComponent(issueKey)}/remotelink`;
}

async function requestJson(
  method: string,
  url: string,
  init: RequestInit,
  action: 'read' | 'link' | 'update',
): Promise<unknown> {
  const response = await requestResponse(method, url, init, action);
  if (!response.ok) {
    throwProviderError(action, response.status);
  }
  try {
    return await response.json();
  } catch {
    throw new ValidationError(
      `jira issue ${action} returned invalid JSON`,
      [`jira issue ${action} returned invalid JSON`],
    );
  }
}

async function requestResponse(
  method: string,
  url: string,
  init: RequestInit,
  action: 'read' | 'link' | 'update',
): Promise<Response> {
  try {
    return await fetch(url, { ...init, method });
  } catch {
    throw new JiraProviderError(action, null);
  }
}

function throwProviderError(action: 'read' | 'link' | 'update', status: number): never {
  throw new JiraProviderError(action, status);
}

function snapshotFromPayload(
  locator: JiraIssueLocator,
  payload: unknown,
): JiraIssueSnapshot {
  const root = asRecord(payload);
  const fields = asRecord(root['fields']);
  const responseId = stringValue(root['id']);
  const responseKey = stringValue(root['key']);
  const project = asRecord(fields['project']);
  const responseProjectKey = stringValue(project['key']);
  if (!responseId || !responseKey || !responseProjectKey) {
    throw new ValidationError(
      `jira issue read returned an incomplete issue identity for '${locator.issueKey}'`,
      [`jira issue read returned an incomplete issue identity for '${locator.issueKey}'`],
    );
  }
  const identity = JiraIssueIdentitySchema.safeParse({
    provider: 'jira',
    siteUrl: normalizeAtlassianBaseUrl(locator.siteUrl),
    projectKey: responseProjectKey,
    issueKey: responseKey,
    issueId: responseId,
  });
  if (!identity.success) {
    throw new ValidationError(
      `jira issue read returned an invalid issue identity for '${locator.issueKey}'`,
      [`jira issue read returned an invalid issue identity for '${locator.issueKey}'`],
    );
  }
  assertRequestedLocator(locator, identity.data);

  const summary = stringValue(fields['summary']);
  if (!summary?.trim()) return invalidIssuePayload('summary');
  const description = fields['description'] === null
    ? null
    : parseAdf(fields['description']);
  const labels = parseLabels(fields['labels']);
  const customFields = parseCustomFields(fields);
  const canonicalFields: JiraIssueFields = {
    summary,
    description,
    labels,
    customFields,
  };
  const hash = computeJiraIssueSnapshotHash({ identity: identity.data, fields: canonicalFields });
  const rawUpdated = stringValue(fields['updated']) ?? stringValue(root['updated']);
  const updatedAt = validIsoDate(rawUpdated);
  const revision = {
    revision: rawUpdated?.trim() || hash,
    hash,
    ...(updatedAt ? { updatedAt } : {}),
  };
  try {
    return JiraIssueSnapshotSchema.parse({
      identity: identity.data,
      revision,
      fields: canonicalFields,
    });
  } catch {
    return invalidIssuePayload('canonical fields');
  }
}

function assertRequestedLocator(locator: JiraIssueLocator, identity: JiraIssueIdentity): void {
  if (
    normalizeAtlassianBaseUrl(locator.siteUrl) !== identity.siteUrl ||
    locator.projectKey !== identity.projectKey ||
    locator.issueKey !== identity.issueKey ||
    (locator.issueId !== undefined && locator.issueId !== identity.issueId)
  ) {
    throw new ValidationError(
      `jira issue read returned an identity mismatch for '${locator.issueKey}'`,
      [`jira issue read returned an identity mismatch for '${locator.issueKey}'`],
    );
  }
}

function parseAdf(value: unknown): JiraAdfDocument {
  const parsed = JiraAdfDocumentSchema.safeParse(value);
  if (!parsed.success) return invalidIssuePayload('description');
  return parsed.data;
}

function parseLabels(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) {
    return invalidIssuePayload('labels');
  }
  return value as string[];
}

function parseCustomFields(fields: Record<string, unknown>): Record<string, import('@agentboard/contracts').JsonValue> {
  const customFields: Record<string, import('@agentboard/contracts').JsonValue> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!key.startsWith('customfield_')) continue;
    const parsed = JsonValueSchema.safeParse(value);
    if (!parsed.success) return invalidIssuePayload(`custom field '${key}'`);
    customFields[key] = parsed.data;
  }
  return customFields;
}

function jiraPatchFields(patch: JiraIssuePatch): Record<string, unknown> {
  return {
    ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.labels !== undefined ? { labels: patch.labels } : {}),
    ...(patch.customFields ?? {}),
  };
}

function assertPatchCustomFieldKeys(patch: JiraIssuePatch): void {
  for (const key of Object.keys(patch.customFields ?? {})) {
    if (!/^customfield_[0-9]+$/.test(key)) {
      throw new ValidationError(
        `jira issue update received invalid custom field '${key}'`,
        [`jira issue update received invalid custom field '${key}'`],
      );
    }
  }
}

function patchAlreadyApplied(fields: JiraIssueFields, patch: JiraIssuePatch): boolean {
  if (patch.summary !== undefined && fields.summary !== patch.summary) return false;
  if (patch.description !== undefined && stableJson(fields.description) !== stableJson(patch.description)) return false;
  if (patch.labels !== undefined && stableJson([...fields.labels].sort()) !== stableJson([...patch.labels].sort())) return false;
  if (patch.customFields !== undefined) {
    for (const [key, value] of Object.entries(patch.customFields)) {
      if (!(key in fields.customFields) || stableJson(fields.customFields[key]) !== stableJson(value)) return false;
    }
  }
  return true;
}

function sameJiraRevision(left: JiraIssueRevision, right: JiraIssueRevision): boolean {
  return left.revision === right.revision && left.hash === right.hash;
}

function stableJson(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, stableValue(entry)]),
    );
  }
  return value;
}

function validateWorkspaceUrl(value: string): string {
  try {
    const parsed = new URL(nonEmpty(value, 'link', 'workspaceUrl'));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('workspace URL protocol is not supported');
    }
    return parsed.toString();
  } catch {
    throw new ValidationError(
      'jira issue link received an invalid workspace URL',
      ['jira issue link received an invalid workspace URL'],
    );
  }
}

function nonEmpty(value: string, action: 'link', field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ValidationError(
      `jira issue ${action} requires ${field}`,
      [`jira issue ${action} requires ${field}`],
    );
  }
  return value.trim();
}

function validIsoDate(value: string | undefined): string | undefined {
  if (!value || Number.isNaN(Date.parse(value))) return undefined;
  return new Date(value).toISOString();
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function invalidIssuePayload(field: string): never {
  throw new ValidationError(
    `jira issue read returned invalid ${field}`,
    [`jira issue read returned invalid ${field}`],
  );
}
