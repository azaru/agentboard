import { ValidationError } from '@agentboard/core';
import {
  RepositoryIdentitySchema,
  type RepositoryIdentity,
} from '@agentboard/contracts';
import { gitHubHeaders } from './client.js';

const GITHUB_WEB_ORIGIN = 'https://github.com';
const GITHUB_API_ORIGIN = 'https://api.github.com';

export interface GitHubRepositoryIdentityRequest {
  owner: string;
  name: string;
  repositoryId?: string;
  provider?: 'github';
  fullName?: string;
  webUrl?: string;
  defaultBranch?: string;
}

export interface ReadGitHubRepositoryIdentityInput {
  identity: GitHubRepositoryIdentityRequest;
  credentials: Record<string, unknown> | null | undefined;
}

export type GitHubRepositoryErrorKind =
  | 'not_found'
  | 'forbidden'
  | 'retryable'
  | 'invalid';

/** A safe, classified failure while reading a GitHub repository identity. */
export class GitHubRepositoryError extends Error {
  constructor(
    public readonly kind: GitHubRepositoryErrorKind,
    message: string,
    public readonly status: number | null,
  ) {
    super(message);
    this.name = 'GitHubRepositoryError';
    this.retryable = kind === 'retryable';
  }

  public readonly retryable: boolean;
}

/**
 * Reads only GitHub's repository metadata endpoint and returns the canonical
 * repository identity used by the product-reset catalog. No contents or
 * checkout endpoint is involved.
 */
export async function readGitHubRepositoryIdentity(
  input: ReadGitHubRepositoryIdentityInput,
): Promise<RepositoryIdentity> {
  const requested = parseRequestedIdentity(input.identity);
  const { apiBaseUrl, token } = parseCredentials(input.credentials);
  const url = `${apiBaseUrl}/repos/${encodeURIComponent(requested.owner)}/${encodeURIComponent(requested.name)}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: gitHubHeaders(token),
    });
  } catch {
    throw new GitHubRepositoryError(
      'retryable',
      'github repository read failed to reach the provider',
      null,
    );
  }

  if (!response.ok) throw providerError(response.status);

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ValidationError(
      'github repository read returned invalid JSON',
      ['github repository read returned invalid JSON'],
    );
  }

  const repository = canonicalRepository(payload);
  assertRequestedIdentity(requested, repository);
  return repository;
}

interface ParsedCredentials {
  apiBaseUrl: string;
  token?: string;
}

function parseCredentials(
  credentials: Record<string, unknown> | null | undefined,
): ParsedCredentials {
  if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
    throw new ValidationError(
      'github repository read received invalid integration credentials',
      ['github repository read received invalid integration credentials'],
    );
  }

  const hasToken = Object.prototype.hasOwnProperty.call(credentials, 'token');
  let token: string | undefined;
  if (hasToken) {
    if (typeof credentials['token'] !== 'string' || !credentials['token'].trim()) {
      throw new ValidationError(
        'github repository read received an invalid token credential',
        ['github repository read received an invalid token credential'],
      );
    }
    token = credentials['token'].trim();
  }
  const apiBaseUrl = normalizeGitHubApiBaseUrl(credentials['apiBaseUrl']);
  const baseUrl = normalizeGitHubApiBaseUrl(credentials['baseUrl']);
  return {
    apiBaseUrl: credentials['apiBaseUrl'] !== undefined ? apiBaseUrl : baseUrl,
    ...(token ? { token } : {}),
  };
}

function normalizeGitHubApiBaseUrl(value: unknown): string {
  if (value === undefined || value === null || value === '') return GITHUB_API_ORIGIN;
  if (typeof value !== 'string' || !value.trim()) {
    throw new ValidationError(
      'github repository read received an invalid GitHub API base URL',
      ['github repository read received an invalid GitHub API base URL'],
    );
  }

  try {
    const parsed = new URL(value.trim());
    const path = parsed.pathname.replace(/\/+$/, '');
    const isGitHubHost = parsed.hostname.toLowerCase() === 'github.com';
    const isGitHubApiHost = parsed.hostname.toLowerCase() === 'api.github.com';
    if (
      parsed.protocol !== 'https:' ||
      parsed.port ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      path !== '' ||
      (!isGitHubHost && !isGitHubApiHost)
    ) {
      throw new Error('unsupported GitHub API base URL');
    }
    return GITHUB_API_ORIGIN;
  } catch {
    throw new ValidationError(
      'github repository read received an invalid GitHub API base URL',
      ['github repository read received an invalid GitHub API base URL'],
    );
  }
}

function parseRequestedIdentity(value: unknown): GitHubRepositoryIdentityRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw invalidRequestedIdentity();
  }
  const record = value as Record<string, unknown>;
  const allowedKeys = new Set([
    'provider',
    'repositoryId',
    'owner',
    'name',
    'fullName',
    'webUrl',
    'defaultBranch',
  ]);
  if (Object.keys(record).some((key) => !allowedKeys.has(key))) {
    throw invalidRequestedIdentity();
  }
  if (record['provider'] !== undefined && record['provider'] !== 'github') {
    throw invalidRequestedIdentity();
  }

  const owner = repositorySegment(record['owner'], 'owner');
  const name = repositorySegment(record['name'], 'name');
  const repositoryId = optionalIdentityValue(record['repositoryId'], 'repositoryId');
  const fullName = optionalIdentityValue(record['fullName'], 'fullName');
  const defaultBranch = optionalIdentityValue(record['defaultBranch'], 'defaultBranch');
  if (fullName !== undefined && !sameRepositoryText(fullName, `${owner}/${name}`)) {
    throw invalidRequestedIdentity();
  }

  let webUrl: string | undefined;
  if (record['webUrl'] !== undefined) {
    webUrl = normalizeGitHubWebUrl(record['webUrl']);
    if (!sameRepositoryText(webUrl, `${GITHUB_WEB_ORIGIN}/${owner}/${name}`)) {
      throw invalidRequestedIdentity();
    }
  }

  return {
    owner,
    name,
    ...(repositoryId !== undefined ? { repositoryId } : {}),
    ...(fullName !== undefined ? { fullName } : {}),
    ...(webUrl !== undefined ? { webUrl } : {}),
    ...(defaultBranch !== undefined ? { defaultBranch } : {}),
  };
}

function repositorySegment(value: unknown, field: 'owner' | 'name'): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value.trim())
  ) {
    throw new ValidationError(
      `github repository read received an invalid ${field}`,
      [`github repository read received an invalid ${field}`],
    );
  }
  return value.trim();
}

function optionalIdentityValue(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim()) {
    throw new ValidationError(
      `github repository read received an invalid ${field}`,
      [`github repository read received an invalid ${field}`],
    );
  }
  return value.trim();
}

function canonicalRepository(payload: unknown): RepositoryIdentity {
  const root = asRecord(payload);
  const owner = asRecord(root['owner']);
  const repositoryId = stringValue(root['id']);
  const name = optionalString(root['name']);
  const fullName = optionalString(root['full_name']);
  const ownerLogin = optionalString(owner['login']);
  const webUrl = optionalString(root['html_url']);
  const defaultBranch = optionalString(root['default_branch']);
  if (!repositoryId || !name || !fullName || !ownerLogin || !webUrl || !defaultBranch) {
    throw new ValidationError(
      'github repository read returned an incomplete repository identity',
      ['github repository read returned an incomplete repository identity'],
    );
  }

  const normalizedWebUrl = normalizeGitHubWebUrl(webUrl);
  if (normalizedWebUrl !== `${GITHUB_WEB_ORIGIN}/${ownerLogin}/${name}`) {
    throw invalidRepositoryPayload();
  }
  const parsed = RepositoryIdentitySchema.safeParse({
    provider: 'github',
    repositoryId,
    owner: ownerLogin,
    name,
    fullName,
    webUrl: normalizedWebUrl,
    defaultBranch,
  });
  if (!parsed.success) {
    throw new ValidationError(
      'github repository read returned an invalid repository identity',
      ['github repository read returned an invalid repository identity'],
    );
  }
  return parsed.data;
}

function assertRequestedIdentity(
  requested: GitHubRepositoryIdentityRequest,
  actual: RepositoryIdentity,
): void {
  if (
    !sameRepositoryText(actual.owner, requested.owner) ||
    !sameRepositoryText(actual.name, requested.name) ||
    (requested.repositoryId !== undefined && actual.repositoryId !== requested.repositoryId) ||
    (requested.fullName !== undefined && !sameRepositoryText(actual.fullName, requested.fullName)) ||
    (requested.webUrl !== undefined && !sameRepositoryText(actual.webUrl ?? '', requested.webUrl))
  ) {
    throw new ValidationError(
      'github repository read returned a repository identity mismatch',
      ['github repository read returned a repository identity mismatch'],
    );
  }
}

function normalizeGitHubWebUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw invalidRepositoryPayload();
  try {
    const parsed = new URL(value.trim());
    const pathSegments = parsed.pathname.split('/').filter(Boolean);
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname.toLowerCase() !== 'github.com' ||
      parsed.port ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      pathSegments.length !== 2 ||
      pathSegments.some((segment) => !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(segment))
    ) {
      throw new Error('unsupported GitHub web URL');
    }
    return `${GITHUB_WEB_ORIGIN}/${pathSegments[0]}/${pathSegments[1]}`;
  } catch {
    throw invalidRepositoryPayload();
  }
}

function providerError(status: number): GitHubRepositoryError {
  if (status === 404) {
    return new GitHubRepositoryError(
      'not_found',
      'github repository read could not find the repository',
      status,
    );
  }
  if (status === 401 || status === 403) {
    return new GitHubRepositoryError(
      'forbidden',
      'github repository read was forbidden by the provider',
      status,
    );
  }
  if (status === 429 || (status >= 500 && status <= 599)) {
    return new GitHubRepositoryError(
      'retryable',
      `github repository read failed with HTTP ${status}`,
      status,
    );
  }
  return new GitHubRepositoryError(
    'invalid',
    `github repository read failed with HTTP ${status}`,
    status,
  );
}

function invalidRequestedIdentity(): ValidationError {
  return new ValidationError(
    'github repository read received an invalid repository identity',
    ['github repository read received an invalid repository identity'],
  );
}

function invalidRepositoryPayload(): ValidationError {
  return new ValidationError(
    'github repository read returned an invalid repository URL',
    ['github repository read returned an invalid repository URL'],
  );
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function sameRepositoryText(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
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
