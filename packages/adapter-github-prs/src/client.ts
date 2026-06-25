import { ValidationError } from '@agentboard/core';

export interface GitHubRepositoryMetadata {
  name?: string;
  htmlUrl?: string;
  description?: string;
  defaultBranch?: string;
  private?: boolean;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function gitHubHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agentboard',
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

export async function fetchGitHubJson(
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
  return response.json();
}

export async function getGitHubRepository(
  repository: string,
  token?: string
): Promise<GitHubRepositoryMetadata> {
  const repo = asRecord(await fetchGitHubJson(
    `https://api.github.com/repos/${repository}`,
    { headers: gitHubHeaders(token) },
    `github repository ${repository}`
  ));
  return {
    name: optionalString(repo['name']),
    htmlUrl: optionalString(repo['html_url']),
    description: optionalString(repo['description']),
    defaultBranch: optionalString(repo['default_branch']),
    private: typeof repo['private'] === 'boolean' ? repo['private'] : undefined,
  };
}

export interface GitHubPullRequestRef {
  number: number;
  url: string;
}

// Open a PR for an already-pushed head branch. Idempotent: if GitHub reports a PR
// already exists for the head (HTTP 422), the open PR for that head is returned
// instead of failing, so re-running the outbox job never opens a duplicate.
export async function createGitHubPullRequest(input: {
  owner: string;
  repo: string;
  head: string;
  base: string;
  title: string;
  body: string;
  token: string;
}): Promise<GitHubPullRequestRef> {
  const res = await fetch(
    `https://api.github.com/repos/${input.owner}/${input.repo}/pulls`,
    {
      method: 'POST',
      headers: {
        ...gitHubHeaders(input.token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: input.title,
        head: input.head,
        base: input.base,
        body: input.body,
      }),
    }
  );

  if (res.ok) {
    const pr = asRecord(await res.json());
    return { number: Number(pr['number']), url: String(pr['html_url']) };
  }

  if (res.status === 422) {
    const existing = await findOpenGitHubPullRequest(input);
    if (existing) return existing;
  }

  throw new Error(`GitHub open PR failed: ${res.status}`);
}

export async function findOpenGitHubPullRequest(input: {
  owner: string;
  repo: string;
  head: string;
  token: string;
}): Promise<GitHubPullRequestRef | null> {
  const res = await fetch(
    `https://api.github.com/repos/${input.owner}/${input.repo}/pulls` +
      `?head=${encodeURIComponent(`${input.owner}:${input.head}`)}&state=open`,
    { headers: gitHubHeaders(input.token) }
  );
  if (!res.ok) return null;
  const list = await res.json();
  const first = Array.isArray(list) ? asRecord(list[0]) : {};
  if (typeof first['number'] !== 'number') return null;
  return { number: first['number'], url: String(first['html_url']) };
}

export async function createGitHubIssueComment(input: {
  owner: string;
  repo: string;
  number: string;
  token: string;
  body: string;
}): Promise<void> {
  const res = await fetch(
    `https://api.github.com/repos/${input.owner}/${input.repo}/issues/${input.number}/comments`,
    {
      method: 'POST',
      headers: {
        ...gitHubHeaders(input.token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ body: input.body }),
    }
  );

  if (!res.ok) {
    throw new Error(`GitHub comment mirror failed: ${res.status}`);
  }
}
