import {
  basicJsonHeaders,
  credentialString,
  normalizeAtlassianBaseUrl,
} from '@agentboard/adapter-kit';
import { ValidationError } from '@agentboard/core';

export interface ConfluenceCredentials {
  baseUrl: string;
  email: string;
  apiToken: string;
}

export interface ConfluenceSpace {
  id: string;
  key: string;
  name?: string;
  homepageId?: string;
}

export interface ConfluencePage {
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

export interface ConfluencePageList {
  results?: ConfluencePage[];
  _links?: { next?: string; base?: string };
}

export interface ConfluencePageListPage extends ConfluencePageList {
  nextCursor?: string;
}

export interface ConfluencePageSummary {
  id: string;
  title: string;
  url: string;
  parentId?: string;
  spaceId?: string;
}

export interface PublishConfluencePageInput {
  artifactName: string;
  bodyStorage: string;
  existingPageId?: string | null;
  parentId?: string | null;
  spaceKey: string;
  title: string;
}

export { normalizeAtlassianBaseUrl } from '@agentboard/adapter-kit';

export function parseConfluenceCredentials(
  credentials: Record<string, unknown> | null | undefined
): ConfluenceCredentials {
  const baseUrl = credentialString(credentials, 'baseUrl');
  const email = credentialString(credentials, 'email');
  const apiToken = credentialString(credentials, 'apiToken');
  if (!baseUrl || !email || !apiToken) {
    throw new ValidationError(
      'confluence requires baseUrl, email, and apiToken',
      ['confluence requires baseUrl, email, and apiToken']
    );
  }
  return { baseUrl: normalizeAtlassianBaseUrl(baseUrl), email, apiToken };
}

function authHeaders(credentials: ConfluenceCredentials): Record<string, string> {
  return basicJsonHeaders(credentials.email, credentials.apiToken);
}

function normalizedBaseUrl(credentials: ConfluenceCredentials): string {
  return normalizeAtlassianBaseUrl(credentials.baseUrl);
}

export async function confluenceFetch(
  credentials: ConfluenceCredentials,
  pathOrUrl: string,
  init: RequestInit = {}
): Promise<Response> {
  const baseUrl = normalizedBaseUrl(credentials);
  const url = pathOrUrl.startsWith('http')
    ? pathOrUrl
    : `${baseUrl}${pathOrUrl.startsWith('/wiki') ? pathOrUrl : `/wiki${pathOrUrl}`}`;
  const headers = {
    ...authHeaders(credentials),
    ...(init.headers as Record<string, string> | undefined),
  };
  return fetch(url, { ...init, headers });
}

export async function confluenceJson<T>(
  credentials: ConfluenceCredentials,
  pathOrUrl: string,
  init: RequestInit = {},
  label = 'confluence'
): Promise<T> {
  const response = await confluenceFetch(credentials, pathOrUrl, init);
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new ValidationError(
      `${label} failed with HTTP ${response.status}${text ? `: ${text.slice(0, 500)}` : ''}`,
      [`${label} failed with HTTP ${response.status}`]
    );
  }
  try {
    return await response.json() as T;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ValidationError(
      `${label} returned invalid JSON: ${message}`,
      [`${label} returned invalid JSON`]
    );
  }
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

function requiredSpaceKeys(keys: string[]): string[] {
  if (keys.length === 0) {
    throw new ValidationError('confluence config.spaces must include at least one space key', [
      'confluence config.spaces must include at least one space key',
    ]);
  }
  return keys;
}

export async function resolveConfluenceSpaces(
  credentials: ConfluenceCredentials,
  keys: string[]
): Promise<ConfluenceSpace[]> {
  const requiredKeys = requiredSpaceKeys(keys);
  const found: ConfluenceSpace[] = [];
  let cursor: string | undefined;
  do {
    const params = new URLSearchParams();
    for (const key of requiredKeys) params.append('keys', key);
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
  const missing = requiredKeys.filter(key => !foundKeys.has(key));
  if (missing.length > 0) {
    throw new ValidationError(`Confluence spaces not found: ${missing.join(', ')}`, [
      `Confluence spaces not found: ${missing.join(', ')}`,
    ]);
  }
  return found;
}

export async function listConfluenceSpaces(
  credentials: ConfluenceCredentials
): Promise<ConfluenceSpace[]> {
  const found: ConfluenceSpace[] = [];
  let cursor: string | undefined;
  do {
    const params = new URLSearchParams({ limit: '100' });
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
  return found;
}

export async function resolveConfluenceSpaceId(
  credentials: ConfluenceCredentials,
  spaceKey: string
): Promise<string> {
  const spaces = await resolveConfluenceSpaces(credentials, [spaceKey]);
  return spaces[0]!.id;
}

export function confluencePageUrl(credentials: ConfluenceCredentials, page: ConfluencePage): string {
  const baseUrl = normalizedBaseUrl(credentials);
  const webui = page._links?.webui;
  if (!webui) return `${baseUrl}/wiki/pages/${page.id ?? ''}`;
  if (webui.startsWith('http')) return webui;
  return `${baseUrl}${webui.startsWith('/wiki') ? webui : `/wiki${webui}`}`;
}

export async function getConfluencePageDetail(
  credentials: ConfluenceCredentials,
  id: string
): Promise<ConfluencePage> {
  const params = new URLSearchParams({
    'body-format': 'storage',
    'include-labels': 'true',
    'include-version': 'true',
  });
  return confluenceJson<ConfluencePage>(
    credentials,
    `/wiki/api/v2/pages/${encodeURIComponent(id)}?${params.toString()}`,
    {},
    'confluence page'
  );
}

export async function listConfluenceSpacePages(
  credentials: ConfluenceCredentials,
  input: { spaceId: string; bodyFormat?: 'storage'; limit?: number },
  cursor?: string
): Promise<ConfluencePageListPage> {
  const params = new URLSearchParams({
    'space-id': input.spaceId,
    limit: String(input.limit ?? 50),
  });
  if (input.bodyFormat) params.set('body-format', input.bodyFormat);
  if (cursor) params.set('cursor', cursor);
  const page = await confluenceJson<ConfluencePageList>(
    credentials,
    `/wiki/api/v2/pages?${params.toString()}`,
    {},
    'confluence pages'
  );
  return { ...page, nextCursor: nextCursor(page._links?.next) };
}

export async function listConfluencePages(
  credentials: ConfluenceCredentials,
  input: { spaceKey: string }
): Promise<ConfluencePageSummary[]> {
  const spaceId = await resolveConfluenceSpaceId(credentials, input.spaceKey);
  const pages: ConfluencePageSummary[] = [];
  let cursor: string | undefined;
  do {
    const page = await listConfluenceSpacePages(credentials, { spaceId, limit: 100 }, cursor);
    for (const item of page.results ?? []) {
      if (!item.id) continue;
      pages.push({
        id: item.id,
        title: item.title ?? item.id,
        url: confluencePageUrl(credentials, item),
        parentId: item.parentId,
        spaceId: item.spaceId,
      });
    }
    cursor = page.nextCursor;
  } while (cursor);
  return pages;
}

export async function createConfluencePage(
  credentials: ConfluenceCredentials,
  input: {
    bodyStorage: string;
    parentId?: string | null;
    spaceId: string;
    title: string;
  }
): Promise<ConfluencePage> {
  const payload: Record<string, unknown> = {
    spaceId: input.spaceId,
    status: 'current',
    title: input.title,
    body: { representation: 'storage', value: input.bodyStorage },
  };
  if (input.parentId) payload['parentId'] = input.parentId;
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

export async function updateConfluencePage(
  credentials: ConfluenceCredentials,
  input: {
    artifactName: string;
    bodyStorage: string;
    current: ConfluencePage;
    parentId?: string | null;
    spaceId?: string;
    title: string;
  }
): Promise<ConfluencePage> {
  const pageId = input.current.id;
  if (!pageId) throw new ValidationError('confluence page id is required for update', [
    'confluence page id is required for update',
  ]);

  const payload: Record<string, unknown> = {
    id: pageId,
    status: input.current.status ?? 'current',
    title: input.title,
    body: { representation: 'storage', value: input.bodyStorage },
    version: {
      number: (input.current.version?.number ?? 1) + 1,
      message: `AgentBoard publish ${input.artifactName}`,
    },
  };
  if (input.current.spaceId ?? input.spaceId) payload['spaceId'] = input.current.spaceId ?? input.spaceId;
  if (input.parentId ?? input.current.parentId) payload['parentId'] = input.parentId ?? input.current.parentId;
  return confluenceJson<ConfluencePage>(
    credentials,
    `/wiki/api/v2/pages/${encodeURIComponent(pageId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    'confluence update page'
  );
}

export async function publishConfluencePage(
  credentials: ConfluenceCredentials,
  input: PublishConfluencePageInput
): Promise<ConfluencePage> {
  const spaceId = await resolveConfluenceSpaceId(credentials, input.spaceKey);
  if (input.existingPageId) {
    const current = await getConfluencePageDetail(credentials, input.existingPageId);
    return updateConfluencePage(credentials, {
      artifactName: input.artifactName,
      bodyStorage: input.bodyStorage,
      current,
      parentId: input.parentId,
      spaceId,
      title: input.title,
    });
  }
  return createConfluencePage(credentials, {
    bodyStorage: input.bodyStorage,
    parentId: input.parentId,
    spaceId,
    title: input.title,
  });
}
