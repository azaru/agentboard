import type { ProjectIntegrationCreateInput } from '@agentboard/contracts';

export const SUPPORTED_PROVIDERS = ['jira', 'confluence', 'github_prs'] as const;
export type SupportedProvider = typeof SUPPORTED_PROVIDERS[number];

export interface JiraSetupValues {
  name: string;
  baseUrl: string;
  email: string;
  apiToken: string;
  projectKey: string;
}

export interface ConfluenceSetupValues {
  name: string;
  baseUrl: string;
  email: string;
  apiToken: string;
  pageSelections: string;
}

export interface GitHubSetupValues {
  name: string;
  token: string;
  apiBaseUrl: string;
}

export interface ConfluencePageSelection {
  pageId: string;
  pageUrl?: string;
}

export function buildJiraIntegrationPayload(values: JiraSetupValues): ProjectIntegrationCreateInput {
  const baseUrl = required(values.baseUrl, 'Jira site URL');
  const email = required(values.email, 'Jira email');
  const apiToken = required(values.apiToken, 'Jira API token');
  const projectKey = required(values.projectKey, 'Jira project key');

  return {
    provider: 'jira',
    name: connectionName(values.name, 'Jira'),
    config: {
      siteUrl: baseUrl,
      projectKey,
    },
    credentials: {
      baseUrl,
      email,
      apiToken,
    },
  };
}

export function buildConfluenceIntegrationPayload(values: ConfluenceSetupValues): ProjectIntegrationCreateInput {
  const baseUrl = required(values.baseUrl, 'Confluence site URL');
  const email = required(values.email, 'Confluence email');
  const apiToken = required(values.apiToken, 'Confluence API token');
  const readThroughPages = parseConfluencePageSelections(values.pageSelections);

  return {
    provider: 'confluence',
    name: connectionName(values.name, 'Confluence'),
    config: {
      siteUrl: baseUrl,
      readThroughPages,
    },
    credentials: {
      baseUrl,
      email,
      apiToken,
    },
  };
}

export function buildGitHubIntegrationPayload(values: GitHubSetupValues): ProjectIntegrationCreateInput {
  const token = required(values.token, 'GitHub token');
  const apiBaseUrl = optional(values.apiBaseUrl);

  return {
    provider: 'github_prs',
    name: connectionName(values.name, 'GitHub'),
    config: {},
    credentials: {
      token,
      ...(apiBaseUrl ? { apiBaseUrl } : {}),
    },
  };
}

/**
 * Converts one page URL or numeric page id per line into the shape consumed by
 * the product-reset Confluence context reader. Keeping this parser here means
 * the browser never needs to expose the provider's raw configuration format.
 */
export function parseConfluencePageSelections(input: string): ConfluencePageSelection[] {
  const entries = input
    .split(/\r?\n/)
    .map(value => value.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    throw new Error('At least one Confluence page URL or page ID is required.');
  }

  const selections: ConfluencePageSelection[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const selection = parseConfluencePageSelection(entry);
    if (seen.has(selection.pageId)) continue;
    seen.add(selection.pageId);
    selections.push(selection);
  }
  return selections;
}

function parseConfluencePageSelection(value: string): ConfluencePageSelection {
  if (/^\d+$/.test(value)) return { pageId: value };

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Confluence page entry '${value}' must be a numeric page ID or an absolute page URL.`);
  }

  if (url.protocol !== 'https:') {
    throw new Error(`Confluence page URL '${value}' must use HTTPS.`);
  }

  const match = /(?:^|\/)pages\/(\d+)(?:\/|$)/.exec(url.pathname);
  if (!match?.[1]) {
    throw new Error(`Confluence page URL '${value}' does not contain a /pages/<numeric-id> path.`);
  }

  return { pageId: match[1], pageUrl: url.toString() };
}

function connectionName(value: string, fallback: string): string {
  return optional(value) ?? fallback;
}

function required(value: string, label: string): string {
  const normalized = optional(value);
  if (!normalized) throw new Error(`${label} is required.`);
  return normalized;
}

function optional(value: string): string | undefined {
  const normalized = value.trim();
  return normalized || undefined;
}
