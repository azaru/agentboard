import {
  ConfluenceReadThroughDocumentSchema,
  type ConfluenceReadThroughDocument,
} from '@agentboard/contracts';
import { normalizeAtlassianBaseUrl } from '@agentboard/adapter-kit';
import {
  confluenceFetch,
  parseConfluenceCredentials,
  type ConfluenceCredentials,
  type ConfluencePage,
} from './client.js';

const MAX_PAGES_PER_READ = 100;
const MAX_BODY_CHARACTERS = 250_000;

export interface ReadConfluencePageInput {
  credentials: Record<string, unknown>;
  pageId: string;
  /** Optional catalog URL. It is checked against the configured site before fetching. */
  pageUrl?: string;
}

export interface ReadConfluencePagesInput {
  credentials: Record<string, unknown>;
  pages: readonly ReadConfluencePageSelection[];
}

export interface ReadConfluencePageSelection {
  pageId: string;
  pageUrl?: string;
}

export type ConfluenceReadErrorKind =
  | 'not_found'
  | 'forbidden'
  | 'retryable'
  | 'invalid';

interface ConfluenceBodyFormat {
  value?: string | Record<string, unknown>;
}

interface ConfluenceBody {
  storage?: ConfluenceBodyFormat;
  plaintext?: ConfluenceBodyFormat;
  view?: ConfluenceBodyFormat;
  export_view?: ConfluenceBodyFormat;
  atlas_doc_format?: ConfluenceBodyFormat;
}

/** A provider error with a stable category for the caller's retry policy. */
export class ConfluenceReadError extends Error {
  constructor(
    readonly kind: ConfluenceReadErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ConfluenceReadError';
  }
}

/**
 * Reads one selected Confluence page into the ephemeral runner-context DTO.
 * The request is deliberately GET-only and asks only for storage and version
 * data; no page body is cached or written by this capability.
 */
export async function readConfluencePage(
  input: ReadConfluencePageInput,
): Promise<ConfluenceReadThroughDocument> {
  const pageId = requiredPageId(input.pageId);
  const credentials = readCredentials(input.credentials);
  const baseUrl = normalizedBaseUrl(credentials);
  if (input.pageUrl) assertSiteUrl(input.pageUrl, baseUrl, pageId);

  const page = await fetchReadPage(credentials, pageId);
  assertResponseIdentity(page, pageId);
  const pageUrl = responsePageUrl(credentials, page, pageId);
  if (input.pageUrl) assertSamePageUrl(input.pageUrl, pageUrl, pageId);

  const version = page.version?.number;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new ConfluenceReadError(
      'invalid',
      `Confluence page '${pageId}' did not include a valid version`,
    );
  }

  const body = pageBodyText(page);
  if (!body) {
    throw new ConfluenceReadError(
      'invalid',
      `Confluence page '${pageId}' did not include readable body content`,
    );
  }
  if (body.length > MAX_BODY_CHARACTERS) {
    throw new ConfluenceReadError(
      'invalid',
      `Confluence page '${pageId}' exceeds the ${MAX_BODY_CHARACTERS}-character read limit`,
    );
  }

  const result = ConfluenceReadThroughDocumentSchema.parse({
    reference: {
      kind: 'confluence',
      pageId,
      pageVersion: String(version),
      pageUrl,
    },
    title: normalizeTitle(page.title, pageId),
    body,
  });
  return result;
}

/** Reads the selected pages sequentially to keep provider pressure bounded. */
export async function readConfluencePages(
  input: ReadConfluencePagesInput,
): Promise<ConfluenceReadThroughDocument[]> {
  if (input.pages.length > MAX_PAGES_PER_READ) {
    throw new ConfluenceReadError(
      'invalid',
      `Confluence read is limited to ${MAX_PAGES_PER_READ} pages`,
    );
  }
  const seen = new Set<string>();
  const result: ConfluenceReadThroughDocument[] = [];
  for (const page of input.pages) {
    if (seen.has(page.pageId)) {
      throw new ConfluenceReadError('invalid', `Confluence page '${page.pageId}' was selected more than once`);
    }
    seen.add(page.pageId);
    result.push(await readConfluencePage({
      credentials: input.credentials,
      pageId: page.pageId,
      pageUrl: page.pageUrl,
    }));
  }
  return result;
}

async function fetchReadPage(
  credentials: ConfluenceCredentials,
  pageId: string,
): Promise<ConfluencePage> {
  const params = new URLSearchParams({
    'body-format': 'storage',
    'include-version': 'true',
  });
  let response: Response;
  try {
    response = await confluenceFetch(
      credentials,
      `/wiki/api/v2/pages/${encodeURIComponent(pageId)}?${params.toString()}`,
      { method: 'GET' },
    );
  } catch {
    throw new ConfluenceReadError(
      'retryable',
      `Confluence page '${pageId}' could not be reached`,
    );
  }
  if (!response.ok) throw providerError(pageId, response.status);
  try {
    return await response.json() as ConfluencePage;
  } catch {
    throw new ConfluenceReadError(
      'invalid',
      `Confluence page '${pageId}' returned invalid JSON`,
      response.status,
    );
  }
}

function providerError(pageId: string, status: number): ConfluenceReadError {
  if (status === 404) {
    return new ConfluenceReadError('not_found', `Confluence page '${pageId}' was not found`, status);
  }
  if (status === 401 || status === 403) {
    return new ConfluenceReadError('forbidden', `Confluence denied access to page '${pageId}'`, status);
  }
  if (status === 408 || status === 425 || status === 429 || status >= 500) {
    return new ConfluenceReadError('retryable', `Confluence page '${pageId}' request failed with HTTP ${status}`, status);
  }
  return new ConfluenceReadError('invalid', `Confluence page '${pageId}' request failed with HTTP ${status}`, status);
}

function normalizedBaseUrl(credentials: ConfluenceCredentials): string {
  return normalizeAtlassianBaseUrl(credentials.baseUrl);
}

function readCredentials(input: Record<string, unknown>): ConfluenceCredentials {
  try {
    return parseConfluenceCredentials(input);
  } catch {
    throw new ConfluenceReadError('invalid', 'Confluence credentials are invalid');
  }
}

function requiredPageId(value: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 255) {
    throw new ConfluenceReadError('invalid', 'Confluence pageId must be a non-empty string of at most 255 characters');
  }
  return value.trim();
}

function assertSiteUrl(value: string, baseUrl: string, pageId: string): void {
  const parsed = parseProviderUrl(value);
  if (!urlBelongsToBase(parsed, baseUrl)) {
    throw new ConfluenceReadError('forbidden', `Confluence page '${pageId}' URL is outside the configured site`);
  }
}

function assertSamePageUrl(configuredUrl: string, responseUrl: string, pageId: string): void {
  const configured = parseProviderUrl(configuredUrl);
  const response = parseProviderUrl(responseUrl);
  if (configured.origin !== response.origin) {
    throw new ConfluenceReadError('invalid', `Confluence page '${pageId}' URL identity changed during read`);
  }
}

function responsePageUrl(
  credentials: ConfluenceCredentials,
  page: ConfluencePage,
  pageId: string,
): string {
  const baseUrl = normalizedBaseUrl(credentials);
  const webui = page._links?.webui;
  const candidate = webui
    ? resolveRelativeUrl(webui, baseUrl)
    : resolveRelativeUrl(`/wiki/pages/${encodeURIComponent(pageId)}`, baseUrl);
  if (!urlBelongsToBase(candidate, baseUrl)) {
    throw new ConfluenceReadError('invalid', `Confluence page '${pageId}' returned a URL outside the configured site`);
  }
  return candidate.toString();
}

function resolveRelativeUrl(value: string, baseUrl: string): URL {
  const normalized = normalizeAtlassianBaseUrl(baseUrl);
  if (/^https?:\/\//i.test(value)) return parseProviderUrl(value);
  const path = value.startsWith('/wiki') ? value : `/wiki${value.startsWith('/') ? value : `/${value}`}`;
  return new URL(path, `${normalized}/`);
}

function parseProviderUrl(value: string): URL {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('unsupported protocol');
    return parsed;
  } catch {
    throw new ConfluenceReadError('invalid', 'Confluence page URL must be an absolute HTTP(S) URL');
  }
}

function urlBelongsToBase(value: URL, baseUrl: string): boolean {
  const base = new URL(`${normalizeAtlassianBaseUrl(baseUrl)}/`);
  if (value.origin !== base.origin) return false;
  const basePath = base.pathname.replace(/\/+$/, '');
  return basePath === '' || value.pathname === basePath || value.pathname.startsWith(`${basePath}/`);
}

function assertResponseIdentity(page: ConfluencePage, pageId: string): void {
  if (String(page.id ?? '') !== pageId) {
    throw new ConfluenceReadError('invalid', `Confluence page response identity mismatch for '${pageId}'`);
  }
}

function normalizeTitle(value: string | undefined, pageId: string): string {
  const title = value?.trim() || pageId;
  return title.slice(0, 1_000);
}

function pageBodyText(page: ConfluencePage): string {
  const body = page.body as ConfluenceBody | undefined;
  const storage = formatValue(body?.storage);
  if (storage) return storageToMarkdown(storage);
  const plaintext = formatValue(body?.plaintext) ?? formatValue(body?.view) ?? formatValue(body?.export_view);
  if (plaintext) return storageToMarkdown(plaintext);
  const atlas = formatValue(body?.atlas_doc_format);
  if (atlas) return atlasDocumentToText(atlas);
  return '';
}

function storageToMarkdown(storage: string): string {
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

function formatValue(value: ConfluenceBodyFormat | undefined): string | undefined {
  if (!value) return undefined;
  if (typeof value.value === 'string') return value.value;
  if (value.value && typeof value.value === 'object') return JSON.stringify(value.value);
  return undefined;
}

function atlasDocumentToText(value: string): string {
  let document: unknown;
  try {
    document = JSON.parse(value);
  } catch {
    throw new ConfluenceReadError('invalid', 'Confluence atlas document format was not valid JSON');
  }
  return flattenAtlasNode(document).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function flattenAtlasNode(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  if (Array.isArray(value)) return value.map(flattenAtlasNode).join('');
  const node = value as Record<string, unknown>;
  if (typeof node['text'] === 'string') return node['text'];
  const content = flattenAtlasNode(node['content']);
  const type = typeof node['type'] === 'string' ? node['type'] : '';
  const block = new Set(['paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem', 'bulletList', 'orderedList', 'tableRow']);
  return block.has(type) ? `${content}\n` : content;
}
