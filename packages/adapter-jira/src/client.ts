import {
  basicAuthHeader,
  basicJsonHeaders,
  credentialString,
  normalizeAtlassianBaseUrl,
} from '@agentboard/adapter-kit';
import { ValidationError } from '@agentboard/core';

export interface AdfNode {
  type: string;
  text?: string;
  content?: AdfNode[];
}

export interface JiraIssue {
  id?: string;
  key?: string;
  fields?: {
    summary?: string;
    description?: AdfNode | string | null;
    status?: { name?: string };
    labels?: string[];
  };
}

export interface JiraIssueComment {
  id?: string | number;
  author?: { displayName?: string };
  body?: AdfNode | string | null;
}

interface JiraSearchPage {
  issues?: JiraIssue[];
  total?: number;
  startAt?: number;
  maxResults?: number;
  isLast?: boolean;
  nextPageToken?: string;
}

interface JiraCommentPage {
  comments?: JiraIssueComment[];
  total?: number;
  startAt?: number;
  maxResults?: number;
}

interface JiraTransition {
  id?: string;
  name?: string;
  to?: { name?: string };
}

export { credentialString, normalizeAtlassianBaseUrl } from '@agentboard/adapter-kit';

export function requiredJiraCredential(
  credentials: Record<string, unknown> | null | undefined,
  key: string
): string {
  const value = credentialString(credentials, key);
  if (!value) {
    throw new ValidationError(
      `jira sync requires credential '${key}'`,
      [`jira sync requires credential '${key}'`]
    );
  }
  return value;
}

export const jiraBasicAuthHeader = basicAuthHeader;

export async function fetchJiraJson(
  url: string,
  init: RequestInit,
  label: string
): Promise<unknown> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new ValidationError(
      `${label} discovery failed with HTTP ${response.status}`,
      [`${label} discovery failed with HTTP ${response.status}`]
    );
  }
  try {
    return await response.json();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ValidationError(
      `${label} discovery returned invalid JSON: ${message}`,
      [`${label} discovery returned invalid JSON`]
    );
  }
}

export async function fetchJiraIssues(
  credentials: Record<string, unknown> | null,
  projectKey: string
): Promise<JiraIssue[]> {
  const baseUrl = normalizeAtlassianBaseUrl(requiredJiraCredential(credentials, 'baseUrl'));
  const email = requiredJiraCredential(credentials, 'email');
  const token = requiredJiraCredential(credentials, 'apiToken');
  const fields = 'summary,description,status,labels';
  const jql = `project = ${projectKey} ORDER BY created ASC`;

  const request = async (url: string): Promise<Response> =>
    fetch(url, {
      headers: basicJsonHeaders(email, token),
    });

  const issues: JiraIssue[] = [];
  let nextPageToken: string | undefined;
  let useOffsetSearch = false;
  let startAt = 0;

  for (let page = 0; page < 100; page += 1) {
    const params = new URLSearchParams({ jql, fields, maxResults: '100' });
    if (nextPageToken) params.set('nextPageToken', nextPageToken);
    if (useOffsetSearch) params.set('startAt', String(startAt));

    const path = useOffsetSearch ? '/rest/api/3/search' : '/rest/api/3/search/jql';
    let response = await request(`${baseUrl}${path}?${params.toString()}`);
    if (!useOffsetSearch && [404, 405, 410].includes(response.status)) {
      useOffsetSearch = true;
      const offsetParams = new URLSearchParams({ jql, fields, maxResults: '100', startAt: '0' });
      response = await request(`${baseUrl}/rest/api/3/search?${offsetParams.toString()}`);
    }
    if (!response.ok) {
      throw new ValidationError(
        `jira issue sync failed with HTTP ${response.status}`,
        [`jira issue sync failed with HTTP ${response.status}`]
      );
    }

    const pageBody = await response.json() as JiraSearchPage;
    const pageIssues = Array.isArray(pageBody.issues) ? pageBody.issues : [];
    issues.push(...pageIssues);

    if (useOffsetSearch) {
      const returned = pageIssues.length;
      startAt = (pageBody.startAt ?? startAt) + returned;
      const total = pageBody.total ?? issues.length;
      if (returned === 0 || startAt >= total) break;
      continue;
    }

    nextPageToken = typeof pageBody.nextPageToken === 'string' ? pageBody.nextPageToken : undefined;
    if (pageBody.isLast === true || !nextPageToken) break;
  }

  return issues;
}

export async function fetchJiraIssueComments(
  credentials: Record<string, unknown> | null,
  issueKey: string
): Promise<JiraIssueComment[]> {
  const baseUrl = normalizeAtlassianBaseUrl(requiredJiraCredential(credentials, 'baseUrl'));
  const email = requiredJiraCredential(credentials, 'email');
  const token = requiredJiraCredential(credentials, 'apiToken');

  const comments: JiraIssueComment[] = [];
  let startAt = 0;
  for (let page = 0; page < 100; page += 1) {
    const params = new URLSearchParams({ startAt: String(startAt), maxResults: '100' });
    const response = await fetch(
      `${baseUrl}/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment?${params.toString()}`,
      {
        headers: basicJsonHeaders(email, token),
      }
    );
    if (!response.ok) {
      throw new ValidationError(
        `jira comment sync failed with HTTP ${response.status}`,
        [`jira comment sync failed with HTTP ${response.status}`]
      );
    }

    const pageBody = await response.json() as JiraCommentPage;
    const pageComments = Array.isArray(pageBody.comments) ? pageBody.comments : [];
    comments.push(...pageComments);

    const returned = pageComments.length;
    startAt = (pageBody.startAt ?? startAt) + returned;
    const total = pageBody.total ?? comments.length;
    if (returned === 0 || startAt >= total) break;
  }

  return comments;
}

export interface JiraProjectSummary {
  id?: string;
  key: string;
  name?: string;
}

export interface JiraProjectDiscovery {
  project: Record<string, unknown>;
  statusOrder: string[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export async function fetchJiraProjectDiscovery(input: {
  projectKey: string;
  baseUrl: string;
  email: string;
  apiToken: string;
}): Promise<JiraProjectDiscovery> {
  const root = normalizeAtlassianBaseUrl(input.baseUrl);
  const authHeader = jiraBasicAuthHeader(input.email, input.apiToken);
  const project = asRecord(await fetchJiraJson(
    `${root}/rest/api/3/project/${encodeURIComponent(input.projectKey)}`,
    { headers: { Authorization: authHeader, Accept: 'application/json' } },
    'jira project'
  ));
  const statusesPayload = await fetchJiraJson(
    `${root}/rest/api/3/project/${encodeURIComponent(input.projectKey)}/statuses`,
    { headers: { Authorization: authHeader, Accept: 'application/json' } },
    'jira statuses'
  );

  const statuses = new Set<string>();
  const statusOrder: string[] = [];
  if (Array.isArray(statusesPayload)) {
    for (const issueType of statusesPayload) {
      const issueTypeRecord = asRecord(issueType);
      const issueStatuses = Array.isArray(issueTypeRecord['statuses']) ? issueTypeRecord['statuses'] : [];
      for (const status of issueStatuses) {
        const statusRecord = asRecord(status);
        const name = credentialString(statusRecord, 'name');
        if (name && !statuses.has(name)) {
          statuses.add(name);
          statusOrder.push(name);
        }
      }
    }
  }

  return { project, statusOrder };
}

export async function listJiraProjects(
  credentials: Record<string, unknown> | null
): Promise<JiraProjectSummary[]> {
  const baseUrl = normalizeAtlassianBaseUrl(requiredJiraCredential(credentials, 'baseUrl'));
  const email = requiredJiraCredential(credentials, 'email');
  const token = requiredJiraCredential(credentials, 'apiToken');

  const projects: JiraProjectSummary[] = [];
  let startAt = 0;
  for (let page = 0; page < 100; page += 1) {
    const params = new URLSearchParams({ maxResults: '50', startAt: String(startAt) });
    const payload = await fetchJiraJson(
      `${baseUrl}/rest/api/3/project/search?${params.toString()}`,
      { headers: basicJsonHeaders(email, token) },
      'jira projects'
    ) as { values?: Array<Record<string, unknown>>; total?: number; isLast?: boolean };

    const values = Array.isArray(payload.values) ? payload.values : [];
    for (const value of values) {
      const key = typeof value['key'] === 'string' ? value['key'] : undefined;
      if (!key) continue;
      projects.push({
        key,
        id: typeof value['id'] === 'string' ? value['id'] : undefined,
        name: typeof value['name'] === 'string' ? value['name'] : undefined,
      });
    }

    startAt += values.length;
    const total = typeof payload.total === 'number' ? payload.total : projects.length;
    if (payload.isLast === true || values.length === 0 || startAt >= total) break;
  }

  return projects;
}

export async function createJiraIssueComment(input: {
  baseUrl: string;
  email: string;
  apiToken: string;
  issueKey: string;
  text: string;
}): Promise<void> {
  const adfBody = {
    body: {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: input.text }],
        },
      ],
    },
  };

  const response = await fetch(
    `${normalizeAtlassianBaseUrl(input.baseUrl)}/rest/api/3/issue/${input.issueKey}/comment`,
    {
      method: 'POST',
      headers: basicJsonHeaders(input.email, input.apiToken, {
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify(adfBody),
    }
  );

  if (!response.ok) {
    throw new Error(`Jira comment mirror failed: ${response.status}`);
  }
}

export async function getJiraIssueStatus(input: {
  baseUrl: string;
  email: string;
  apiToken: string;
  issueKey: string;
}): Promise<string | null> {
  const params = new URLSearchParams({ fields: 'status' });
  const payload = await fetchJiraJson(
    `${normalizeAtlassianBaseUrl(input.baseUrl)}/rest/api/3/issue/${encodeURIComponent(input.issueKey)}?${params.toString()}`,
    {
      headers: basicJsonHeaders(input.email, input.apiToken),
    },
    'jira issue'
  ) as JiraIssue;
  return payload.fields?.status?.name ?? null;
}

function comparableJiraStatusName(value: string | null | undefined): string {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export async function transitionJiraIssueToStatus(input: {
  baseUrl: string;
  email: string;
  apiToken: string;
  issueKey: string;
  statusName: string;
}): Promise<'transitioned' | 'unchanged'> {
  const current = await getJiraIssueStatus(input);
  const targetStatus = comparableJiraStatusName(input.statusName);
  if (comparableJiraStatusName(current) === targetStatus) return 'unchanged';

  const transitionsPayload = await fetchJiraJson(
    `${normalizeAtlassianBaseUrl(input.baseUrl)}/rest/api/3/issue/${encodeURIComponent(input.issueKey)}/transitions`,
    { headers: basicJsonHeaders(input.email, input.apiToken) },
    'jira issue transitions'
  ) as { transitions?: JiraTransition[] };
  const transitions = Array.isArray(transitionsPayload.transitions)
    ? transitionsPayload.transitions
    : [];
  const transition = transitions.find(candidate =>
    comparableJiraStatusName(candidate.to?.name) === targetStatus ||
    comparableJiraStatusName(candidate.name) === targetStatus
  );
  if (!transition?.id) {
    throw new Error(`Jira issue '${input.issueKey}' has no transition to '${input.statusName}'`);
  }

  const response = await fetch(
    `${normalizeAtlassianBaseUrl(input.baseUrl)}/rest/api/3/issue/${encodeURIComponent(input.issueKey)}/transitions`,
    {
      method: 'POST',
      headers: basicJsonHeaders(input.email, input.apiToken, {
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({ transition: { id: transition.id } }),
    }
  );
  if (!response.ok) {
    throw new Error(`Jira issue transition failed: ${response.status}`);
  }
  return 'transitioned';
}
