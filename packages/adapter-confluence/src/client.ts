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

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function parseConfluenceCredentials(
  credentials: Record<string, unknown> | null | undefined
): ConfluenceCredentials {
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

export async function confluenceFetch(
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

export async function confluenceJson<T>(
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
