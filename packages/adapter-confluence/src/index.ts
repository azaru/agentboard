import type {
  AdapterArtifact,
  ArtifactPublishPlan,
  ArtifactPublishResult,
  ArtifactPublishTaskContext,
  CapabilityAdapter,
  DocumentationDocument,
  DocumentationPublishJob,
  EnabledProjectIntegration,
  SyncRuntime,
} from '@agentboard/core';
import {
  ValidationError,
} from '@agentboard/core';
import {
  confluenceFetch,
  confluenceJson,
  parseConfluenceCredentials as parseCredentials,
  type ConfluenceCredentials,
  type ConfluencePage,
  type ConfluencePageList,
  type ConfluenceSpace,
} from './client.js';

interface ConfluenceConfig {
  spaces?: unknown;
  labels?: unknown;
  cql?: unknown;
  publish?: unknown;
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
  runtime: SyncRuntime,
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
        await runtime.documentation.upsert({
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

  const deleted = await runtime.documentation.markMissingDeleted(integration.id, activeExternalIds);
  await runtime.documentation.updateSyncState(integration.id, {
    cursor: null,
    lastSourceUpdatedAt: latestSourceUpdatedAt,
    metadata: { scanned, upserted, skipped, spaces: spaces.map(space => space.key) },
  });
  await runtime.documentation.recordEvent({
    type: 'documentation.synced',
    projectId: integration.project.id,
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

export function planConfluencePublication(
  input: {
    task: ArtifactPublishTaskContext;
    integration: { config: Record<string, unknown> };
    artifact: AdapterArtifact;
    runId: string;
  }
): ArtifactPublishPlan | null {
  const publish = parsePublishConfig(input.integration.config ?? {});
  const rule = publish.artifacts[input.artifact.name];
  if (!rule) return null;
  const values = {
    taskKey: input.task.taskKey,
    taskTitle: input.task.taskTitle,
    artifactName: input.artifact.name,
    runId: input.runId,
  };
  const spaceKey = rule.spaceKey ?? publish.spaceKey;
  if (!spaceKey) return null;
  const title = renderTemplate(rule.titleTemplate ?? '{taskKey} {artifactName}', values).trim();
  const publishKey = renderTemplate(rule.publishKeyTemplate ?? 'task:{taskKey}:{artifactName}', values).trim();
  if (!title || !publishKey) return null;
  return {
    publishKey,
    title,
    spaceKey,
    parentId: rule.parentId ?? publish.parentId,
    labels: [...publish.labels, ...(rule.labels ?? [])],
  };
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

export async function publishConfluenceJob(input: {
  job: DocumentationPublishJob;
  existingDocument?: DocumentationDocument | null;
  credentials?: Record<string, unknown> | null;
}): Promise<ArtifactPublishResult> {
  const credentials = parseCredentials(input.credentials);
  const { job, existingDocument } = input;
  const bodyStorage = markdownToConfluenceStorage(job.artifactContent);
  const spaceId = await spaceIdForKey(credentials, job.spaceKey);
  const page = existingDocument?.externalId
    ? await updatePage(credentials, job, await getCurrentPage(credentials, existingDocument.externalId), bodyStorage)
    : await createPage(credentials, job, spaceId, bodyStorage);
  const pageId = page.id ?? existingDocument?.externalId;
  if (!pageId) throw new Error('Confluence response did not include page id');

  return {
    externalId: pageId,
    spaceKey: job.spaceKey,
    title: page.title ?? job.title,
    url: pageUrl(credentials, page),
    labels: job.labels,
    versionNumber: page.version?.number ?? ((existingDocument?.versionNumber ?? 0) + 1),
    sourceUpdatedAt: page.version?.createdAt ?? new Date(),
    bodyStorage,
    bodyMarkdown: job.artifactContent,
    metadata: { provider: 'confluence', publishedFromRunId: job.runId, artifactName: job.artifactName },
    publishKey: job.publishKey,
  };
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
      sync: ({ runtime, integration, credentials, actor }) =>
        syncConfluenceIntegration(runtime, integration, credentials, actor),
    },
    documentation: {
      storage: 'documentation_documents',
    },
    artifacts: {
      planPublication: ({ task, integration, artifact, runId }) =>
        planConfluencePublication({ task, integration, artifact, runId }),
      publishJob: ({ job, existingDocument, credentials }) =>
        publishConfluenceJob({ job, existingDocument, credentials }),
    },
  },
};
