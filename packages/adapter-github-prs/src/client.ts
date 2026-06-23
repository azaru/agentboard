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
