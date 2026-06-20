import type { CapabilityAdapter, Db, EnabledProjectIntegration, DocumentationPublishJob } from '@agentboard/core';
import {
  appendEvent,
  claimDocumentationPublishJobs,
  enqueueDocumentationPublishJob,
  getDocumentationDocumentByPublishKey,
  markDocumentationPublishJobFailed,
  markDocumentationPublishJobSucceeded,
  markMissingDocumentationDeleted,
  updateDocumentationSyncState,
  upsertDocumentationDocument,
  ValidationError,
} from '@agentboard/core';

interface ConfluenceConfig {
  spaces?: unknown;
  labels?: unknown;
  cql?: unknown;
  publish?: unknown;
}

interface ConfluenceCredentials {
  baseUrl: string;
  email: string;
  apiToken: string;
}

interface ConfluenceSpace {
  id: string;
  key: string;
  name?: string;
  homepageId?: string;
}

interface ConfluencePage {
  id?: string;
  status?: string;
  title?: string;
  spaceId?: string;
  parentId?: string;
  version?: { number?: number; createdAt?: string };
  body?: { storage?: { value?: string; representation?: string } };
  labels?: { results?: Array<{ name?: string }> };
  _links?: { webui?: string; base?: string };
}

interface ConfluencePageList {
  results?: ConfluencePage[];
  _links?: { next?: string; base?: string };
}

interface PublishArtifactRule {
  titleTemplate?: string;
  publishKeyTemplate?: string;
  spaceKey?: string;
  parentId?: string;
  labels?: string[];
}

interface PublishConfig {
  spaceKey?: string;
  parentId?: string;
  labels: string[];
  artifacts: Record<string, PublishArtifactRule>;
}

export interface ConfluenceSyncResult {
  ok: true;
  provider: 'confluence';
  scanned: number;
  upserted: number;
  deleted: number;
  skipped: number;
  spaces: string[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(item => typeof item === 'string' ? item.trim() : '').filter(Boolean);
  }
  if (typeof value === 'string') {
    return value.split(',').map(item => item.trim()).filter(Boolean);
  }
  return [];
}

function normalizeSpaces(value: unknown): string[] {
  if (!Array.isArray(value)) return stringArray(value);
  return value
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      const record = asRecord(item);
      return optionalString(record['key']);
    })
    .filter((item): item is string => !!item);
}

function parseCredentials(credentials: Record<string, unknown> | null | undefined): ConfluenceCredentials {
  const baseUrl = optionalString(credentials?.['baseUrl']);
  const email = optionalString(credentials?.['email']);
  const apiToken = optionalString(credentials?.['apiToken']);
  if (!baseUrl || !email || !apiToken) {
    throw new ValidationError(
      'confluence requires baseUrl, email, and apiToken',
      ['confluence requires baseUrl, email, and apiToken']
    );
  }
  return { baseUrl: baseUrl.replace(/\/+$/, ''), email, apiToken };
}

function authHeaders(credentials: ConfluenceCredentials): Record<string, string> {
  return {
    Authorization: `Basic ${Buffer.from(`${credentials.email}:${credentials.apiToken}`).toString('base64')}`,
    Accept: 'application/json',
  };
}

async function confluenceFetch(
  credentials: ConfluenceCredentials,
  pathOrUrl: string,
  init: RequestInit = {}
): Promise<Response> {
  const url = pathOrUrl.startsWith('http')
    ? pathOrUrl
    : `${credentials.baseUrl}${pathOrUrl.startsWith('/wiki') ? pathOrUrl : `/wiki${pathOrUrl}`}`;
  const headers = {
    ...authHeaders(credentials),
    ...(init.headers as Record<string, string> | undefined),
  };
  return fetch(url, { ...init, headers });
}

async function confluenceJson<T>(
  credentials: ConfluenceCredentials,
  pathOrUrl: string,
  init: RequestInit = {},
  label = 'confluence'
): Promise<T> {
  const response = await confluenceFetch(credentials, pathOrUrl, init);
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`${label} failed with HTTP ${response.status}${text ? `: ${text}` : ''}`);
  }
  return response.json() as Promise<T>;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripTags(value: string): string {
  return decodeEntities(value.replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').trim();
}

export function confluenceStorageToMarkdown(storage: string): string {
  return decodeEntities(storage)
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, (_, text) => `\n# ${stripTags(text)}\n`)
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, (_, text) => `\n## ${stripTags(text)}\n`)
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, (_, text) => `\n### ${stripTags(text)}\n`)
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, text) => `\n- ${stripTags(text)}`)
    .replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (_, text) => `\n${stripTags(text)}\n`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function markdownToConfluenceStorage(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: string[] = [];
  let listItems: string[] = [];

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push(`<ul>${listItems.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`);
    listItems = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushList();
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(trimmed);
    if (heading) {
      flushList();
      const level = heading[1]!.length;
      blocks.push(`<h${level}>${escapeHtml(heading[2]!)}</h${level}>`);
      continue;
    }
    const list = /^[-*]\s+(.*)$/.exec(trimmed);
    if (list) {
      listItems.push(list[1]!);
      continue;
    }
    flushList();
    blocks.push(`<p>${escapeHtml(trimmed)}</p>`);
  }
  flushList();
  return blocks.join('');
}

function parsePublishConfig(config: Record<string, unknown>): PublishConfig {
  const publish = asRecord(config['publish']);
  const rawArtifacts = asRecord(publish['artifacts']);
  const artifacts: Record<string, PublishArtifactRule> = {};
  for (const [artifactName, rawRule] of Object.entries(rawArtifacts)) {
    const rule = asRecord(rawRule);
    artifacts[artifactName] = {
      titleTemplate: optionalString(rule['titleTemplate']),
      publishKeyTemplate: optionalString(rule['publishKeyTemplate']),
      spaceKey: optionalString(rule['spaceKey']),
      parentId: optionalString(rule['parentId']),
      labels: stringArray(rule['labels']),
    };
  }
  return {
    spaceKey: optionalString(publish['spaceKey']),
    parentId: optionalString(publish['parentId']),
    labels: stringArray(publish['labels']),
    artifacts,
  };
}

function renderTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key: string) => values[key] ?? '');
}

async function resolveSpaces(credentials: ConfluenceCredentials, keys: string[]): Promise<ConfluenceSpace[]> {
  if (keys.length === 0) {
    throw new ValidationError('confluence config.spaces must include at least one space key', [
      'confluence config.spaces must include at least one space key',
    ]);
  }
  const found: ConfluenceSpace[] = [];
  let cursor: string | undefined;
  do {
    const params = new URLSearchParams();
    for (const key of keys) params.append('keys', key);
    params.set('limit', '50');
    if (cursor) params.set('cursor', cursor);
    const page = await confluenceJson<{ results?: ConfluenceSpace[]; _links?: { next?: string } }>(
      credentials,
      `/wiki/api/v2/spaces?${params.toString()}`,
      {},
      'confluence spaces'
    );
    found.push(...(page.results ?? []).filter(space => space.id && space.key));
    cursor = nextCursor(page._links?.next);
  } while (cursor);

  const foundKeys = new Set(found.map(space => space.key));
  const missing = keys.filter(key => !foundKeys.has(key));
  if (missing.length > 0) {
    throw new ValidationError(`Confluence spaces not found: ${missing.join(', ')}`, [
      `Confluence spaces not found: ${missing.join(', ')}`,
    ]);
  }
  return found;
}

function nextCursor(nextLink: string | undefined): string | undefined {
  if (!nextLink) return undefined;
  try {
    const url = new URL(nextLink, 'https://example.test');
    return url.searchParams.get('cursor') ?? undefined;
  } catch {
    return undefined;
  }
}

function pageLabels(page: ConfluencePage): string[] {
  return (page.labels?.results ?? [])
    .map(label => label.name)
    .filter((name): name is string => typeof name === 'string' && name.trim().length > 0);
}

function pageUrl(credentials: ConfluenceCredentials, page: ConfluencePage): string {
  const webui = page._links?.webui;
  if (!webui) return `${credentials.baseUrl}/wiki/pages/${page.id ?? ''}`;
  if (webui.startsWith('http')) return webui;
  return `${credentials.baseUrl}${webui.startsWith('/wiki') ? webui : `/wiki${webui}`}`;
}

async function pageDetail(credentials: ConfluenceCredentials, id: string): Promise<ConfluencePage> {
  const params = new URLSearchParams({
    'body-format': 'storage',
    'include-labels': 'true',
    'include-version': 'true',
  });
  return confluenceJson<ConfluencePage>(credentials, `/wiki/api/v2/pages/${id}?${params.toString()}`, {}, 'confluence page');
}

export async function discoverConfluenceConfig(
  config: Record<string, unknown>,
  credentialsInput: Record<string, unknown> | undefined
): Promise<Record<string, unknown>> {
  const credentials = parseCredentials(credentialsInput);
  const spaces = await resolveSpaces(credentials, normalizeSpaces(config['spaces']));
  return {
    ...config,
    spaces: spaces.map(space => ({
      id: space.id,
      key: space.key,
      name: space.name,
      homepageId: space.homepageId,
    })),
    labels: stringArray(config['labels']),
  };
}

export async function syncConfluenceIntegration(
  db: Db,
  integration: EnabledProjectIntegration,
  credentialsInput: Record<string, unknown> | null | undefined,
  actor: string
): Promise<ConfluenceSyncResult> {
  if (integration.provider !== 'confluence') {
    throw new ValidationError('integration provider must be confluence', ['integration provider must be confluence']);
  }
  const credentials = parseCredentials(credentialsInput);
  const config = asRecord(integration.config) as ConfluenceConfig;
  const labels = stringArray(config.labels);
  const labelSet = new Set(labels.map(label => label.toLowerCase()));
  const spaces = await resolveSpaces(credentials, normalizeSpaces(config.spaces));
  const activeExternalIds: string[] = [];
  let scanned = 0;
  let upserted = 0;
  let skipped = 0;
  let latestSourceUpdatedAt: string | null = null;

  for (const space of spaces) {
    let cursor: string | undefined;
    do {
      const params = new URLSearchParams({
        'space-id': space.id,
        'body-format': 'storage',
        limit: '50',
      });
      if (cursor) params.set('cursor', cursor);
      const pageList = await confluenceJson<ConfluencePageList>(
        credentials,
        `/wiki/api/v2/pages?${params.toString()}`,
        {},
        'confluence pages'
      );

      for (const listedPage of pageList.results ?? []) {
        if (!listedPage.id) continue;
        scanned++;
        const page = await pageDetail(credentials, listedPage.id);
        const pageId = page.id ?? listedPage.id;
        const labelsForPage = pageLabels(page);
        if (labelSet.size > 0 && !labelsForPage.some(label => labelSet.has(label.toLowerCase()))) {
          skipped++;
          continue;
        }
        const storage = page.body?.storage?.value ?? listedPage.body?.storage?.value ?? '';
        const sourceUpdatedAt = page.version?.createdAt ?? listedPage.version?.createdAt ?? null;
        if (sourceUpdatedAt && (!latestSourceUpdatedAt || sourceUpdatedAt > latestSourceUpdatedAt)) {
          latestSourceUpdatedAt = sourceUpdatedAt;
        }
        await upsertDocumentationDocument(db, {
          projectId: integration.project.id,
          integrationId: integration.id,
          externalId: pageId,
          spaceKey: space.key,
          title: page.title ?? listedPage.title ?? pageId,
          url: pageUrl(credentials, page),
          labels: labelsForPage,
          versionNumber: page.version?.number ?? listedPage.version?.number ?? 0,
          sourceUpdatedAt,
          bodyStorage: storage,
          bodyMarkdown: confluenceStorageToMarkdown(storage),
          metadata: { provider: 'confluence', spaceId: space.id, cql: optionalString(config.cql) },
        });
        activeExternalIds.push(pageId);
        upserted++;
      }
      cursor = nextCursor(pageList._links?.next);
    } while (cursor);
  }

  const deleted = await markMissingDocumentationDeleted(db, integration.id, activeExternalIds);
  await updateDocumentationSyncState(db, integration.id, {
    cursor: null,
    lastSourceUpdatedAt: latestSourceUpdatedAt,
    metadata: { scanned, upserted, skipped, spaces: spaces.map(space => space.key) },
  });
  await appendEvent(db, {
    type: 'documentation.synced',
    boardId: integration.board.id,
    actor,
    payload: { integrationId: integration.id, provider: 'confluence', scanned, upserted, deleted, skipped },
  });

  return {
    ok: true,
    provider: 'confluence',
    scanned,
    upserted,
    deleted,
    skipped,
    spaces: spaces.map(space => space.key),
  };
}

export async function enqueueConfluencePublishJobs(
  db: Db,
  taskKey: string,
  runId: string,
  artifacts: Array<{ name: string; content: string; mimeType?: string }>,
  actor: string
): Promise<DocumentationPublishJob[]> {
  const taskRes = await db.query<{
    id: string;
    title: string;
    board_id: string;
    project_id: string;
  }>(
    `SELECT t.id, t.title, t.board_id, p.id AS project_id
     FROM tasks t
     JOIN projects p ON p.board_id = t.board_id
     WHERE t.key = $1`,
    [taskKey]
  );
  if (taskRes.rows.length === 0) return [];
  const task = taskRes.rows[0]!;

  const integrations = await db.query<{
    id: string;
    config: Record<string, unknown>;
  }>(
    `SELECT id, config
     FROM project_integrations
     WHERE project_id = $1 AND provider = 'confluence' AND enabled = true`,
    [task.project_id]
  );

  const jobs: DocumentationPublishJob[] = [];
  for (const integration of integrations.rows) {
    const publish = parsePublishConfig(integration.config ?? {});
    for (const artifact of artifacts) {
      const rule = publish.artifacts[artifact.name];
      if (!rule) continue;
      const values = {
        taskKey,
        taskTitle: task.title,
        artifactName: artifact.name,
        runId,
      };
      const spaceKey = rule.spaceKey ?? publish.spaceKey;
      if (!spaceKey) continue;
      const title = renderTemplate(rule.titleTemplate ?? '{taskKey} {artifactName}', values).trim();
      const publishKey = renderTemplate(rule.publishKeyTemplate ?? 'task:{taskKey}:{artifactName}', values).trim();
      if (!title || !publishKey) continue;
      jobs.push(await enqueueDocumentationPublishJob(db, {
        projectId: task.project_id,
        integrationId: integration.id,
        runId,
        taskId: task.id,
        artifactName: artifact.name,
        artifactContent: artifact.content,
        artifactMimeType: artifact.mimeType,
        publishKey,
        title,
        spaceKey,
        parentId: rule.parentId ?? publish.parentId,
        labels: [...publish.labels, ...(rule.labels ?? [])],
      }));
    }
  }

  if (jobs.length > 0) {
    await appendEvent(db, {
      type: 'documentation.publish_jobs_created',
      boardId: task.board_id,
      taskId: task.id,
      runId,
      actor,
      payload: { count: jobs.length, jobIds: jobs.map(job => job.id) },
    });
  }

  return jobs;
}

async function spaceIdForKey(credentials: ConfluenceCredentials, spaceKey: string): Promise<string> {
  const spaces = await resolveSpaces(credentials, [spaceKey]);
  return spaces[0]!.id;
}

async function getCurrentPage(credentials: ConfluenceCredentials, pageId: string): Promise<ConfluencePage> {
  return confluenceJson<ConfluencePage>(
    credentials,
    `/wiki/api/v2/pages/${encodeURIComponent(pageId)}?body-format=storage&include-version=true&include-labels=true`,
    {},
    'confluence page'
  );
}

async function createPage(
  credentials: ConfluenceCredentials,
  job: DocumentationPublishJob,
  spaceId: string,
  bodyStorage: string
): Promise<ConfluencePage> {
  const payload: Record<string, unknown> = {
    spaceId,
    status: 'current',
    title: job.title,
    body: { representation: 'storage', value: bodyStorage },
  };
  if (job.parentId) payload['parentId'] = job.parentId;
  return confluenceJson<ConfluencePage>(
    credentials,
    '/wiki/api/v2/pages',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    'confluence create page'
  );
}

async function updatePage(
  credentials: ConfluenceCredentials,
  job: DocumentationPublishJob,
  current: ConfluencePage,
  bodyStorage: string
): Promise<ConfluencePage> {
  const payload: Record<string, unknown> = {
    id: current.id,
    status: current.status ?? 'current',
    title: job.title,
    body: { representation: 'storage', value: bodyStorage },
    version: {
      number: (current.version?.number ?? 1) + 1,
      message: `AgentBoard publish ${job.artifactName}`,
    },
  };
  if (current.spaceId) payload['spaceId'] = current.spaceId;
  if (job.parentId ?? current.parentId) payload['parentId'] = job.parentId ?? current.parentId;
  return confluenceJson<ConfluencePage>(
    credentials,
    `/wiki/api/v2/pages/${encodeURIComponent(current.id ?? job.confluencePageId ?? '')}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    'confluence update page'
  );
}

export async function processConfluencePublishJobs(
  db: Db,
  integration: EnabledProjectIntegration,
  credentialsInput: Record<string, unknown> | null | undefined,
  actor = 'confluence-adapter',
  limit = 10
): Promise<{ processed: number; succeeded: number; failed: number }> {
  const credentials = parseCredentials(credentialsInput);
  const jobs = await claimDocumentationPublishJobs(db, integration.id, limit);
  let succeeded = 0;
  let failed = 0;

  for (const job of jobs) {
    try {
      const bodyStorage = markdownToConfluenceStorage(job.artifactContent);
      const existingDoc = await getDocumentationDocumentByPublishKey(db, job.projectId, job.publishKey);
      const spaceId = await spaceIdForKey(credentials, job.spaceKey);
      const page = existingDoc?.externalId
        ? await updatePage(credentials, job, await getCurrentPage(credentials, existingDoc.externalId), bodyStorage)
        : await createPage(credentials, job, spaceId, bodyStorage);
      const pageId = page.id ?? existingDoc?.externalId;
      if (!pageId) throw new Error('Confluence response did not include page id');

      await upsertDocumentationDocument(db, {
        projectId: job.projectId,
        integrationId: job.integrationId,
        externalId: pageId,
        spaceKey: job.spaceKey,
        title: page.title ?? job.title,
        url: pageUrl(credentials, page),
        labels: job.labels,
        versionNumber: page.version?.number ?? ((existingDoc?.versionNumber ?? 0) + 1),
        sourceUpdatedAt: page.version?.createdAt ?? new Date(),
        bodyStorage,
        bodyMarkdown: job.artifactContent,
        metadata: { provider: 'confluence', publishedFromRunId: job.runId, artifactName: job.artifactName },
        publishKey: job.publishKey,
      });
      await markDocumentationPublishJobSucceeded(db, job.id, pageId);
      await appendEvent(db, {
        type: 'documentation.published',
        taskId: job.taskId ?? undefined,
        runId: job.runId ?? undefined,
        actor,
        payload: { integrationId: job.integrationId, jobId: job.id, pageId, publishKey: job.publishKey },
      });
      succeeded++;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      await markDocumentationPublishJobFailed(db, job.id, message);
      await appendEvent(db, {
        type: 'documentation.publish_failed',
        taskId: job.taskId ?? undefined,
        runId: job.runId ?? undefined,
        actor,
        payload: { integrationId: job.integrationId, jobId: job.id, error: message },
      });
      failed++;
    }
  }

  return { processed: jobs.length, succeeded, failed };
}

export const confluenceAdapter: CapabilityAdapter = {
  provider: 'confluence',
  displayName: 'Confluence',
  kind: 'documentation',
  supportsProjectIntegration: true,
  capabilities: {
    discover: {
      discoverConfig: ({ config, credentials }) => discoverConfluenceConfig(config, credentials ?? undefined),
    },
    sync: {
      sync: ({ db, integration, credentials, actor }) =>
        syncConfluenceIntegration(db, integration, credentials, actor),
    },
    documentation: {
      storage: 'documentation_documents',
    },
    artifacts: {
      enqueuePublishJobs: ({ db, taskKey, runId, artifacts, actor }) =>
        enqueueConfluencePublishJobs(db, taskKey, runId, artifacts, actor),
      processPublishJobs: ({ db, integration, credentials, actor, limit }) =>
        processConfluencePublishJobs(db, integration, credentials, actor, limit),
    },
  },
};
