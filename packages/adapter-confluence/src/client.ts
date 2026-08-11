import {
  basicJsonHeaders,
  credentialString,
  normalizeAtlassianBaseUrl,
  ValidationError,
} from '@agentboard/adapter-kit';

export interface ConfluenceCredentials {
  baseUrl: string;
  email: string;
  apiToken: string;
}

export interface ConfluencePage {
  id?: string;
  title?: string;
  version?: { number?: number };
  body?: {
    storage?: { value?: string | Record<string, unknown> };
    plaintext?: { value?: string | Record<string, unknown> };
    view?: { value?: string | Record<string, unknown> };
    export_view?: { value?: string | Record<string, unknown> };
    atlas_doc_format?: { value?: string | Record<string, unknown> };
  };
  _links?: { webui?: string };
}

export { normalizeAtlassianBaseUrl } from '@agentboard/adapter-kit';

export function parseConfluenceCredentials(
  credentials: Record<string, unknown> | null | undefined,
): ConfluenceCredentials {
  const baseUrl = credentialString(credentials, 'baseUrl');
  const email = credentialString(credentials, 'email');
  const apiToken = credentialString(credentials, 'apiToken');
  if (!baseUrl || !email || !apiToken) {
    throw new ValidationError(
      'confluence requires baseUrl, email, and apiToken',
      ['confluence requires baseUrl, email, and apiToken'],
    );
  }
  return {
    baseUrl: normalizeAtlassianBaseUrl(baseUrl),
    email,
    apiToken,
  };
}

export async function confluenceFetch(
  credentials: ConfluenceCredentials,
  pathOrUrl: string,
  init: RequestInit = {},
): Promise<Response> {
  const baseUrl = normalizeAtlassianBaseUrl(credentials.baseUrl);
  const url = pathOrUrl.startsWith('http')
    ? pathOrUrl
    : `${baseUrl}${pathOrUrl.startsWith('/wiki') ? pathOrUrl : `/wiki${pathOrUrl}`}`;
  const headers = {
    ...basicJsonHeaders(credentials.email, credentials.apiToken),
    ...(init.headers as Record<string, string> | undefined),
  };
  return fetch(url, { ...init, headers });
}
