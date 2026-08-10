import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GitHubRepositoryError,
  readGitHubRepositoryIdentity,
  type GitHubRepositoryIdentityRequest,
} from './index.js';

const identity: GitHubRepositoryIdentityRequest = {
  owner: 'acme',
  name: 'payments',
  repositoryId: '123',
};

const credentials = {
  token: 'github-secret-token',
};

describe('GitHub product-reset repository identity', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads only the repository endpoint and returns a canonical identity', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, repositoryBody()));

    const result = await readGitHubRepositoryIdentity({ identity, credentials });

    expect(result).toEqual({
      provider: 'github',
      repositoryId: '123',
      owner: 'acme',
      name: 'payments',
      fullName: 'acme/payments',
      webUrl: 'https://github.com/acme/payments',
      defaultBranch: 'main',
    });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://api.github.com/repos/acme/payments',
    ]);
    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain('/contents');
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({
      method: 'GET',
      headers: expect.objectContaining({
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer github-secret-token',
        'User-Agent': 'agentboard',
      }),
    }));
    expect(fetchMock.mock.calls[0]?.[1]).not.toHaveProperty('body');
  });

  it('matches repository identity case-insensitively and returns provider casing', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, repositoryBody()));

    const result = await readGitHubRepositoryIdentity({
      identity: {
        owner: 'Acme',
        name: 'Payments',
        repositoryId: '123',
        fullName: 'Acme/Payments',
        webUrl: 'https://github.com/Acme/Payments',
      },
      credentials,
    });

    expect(result).toMatchObject({
      owner: 'acme',
      name: 'payments',
      fullName: 'acme/payments',
      webUrl: 'https://github.com/acme/payments',
    });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.github.com/repos/Acme/Payments');
  });

  it('normalizes the GitHub.com web base to the official API base', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, repositoryBody()));

    await readGitHubRepositoryIdentity({
      identity,
      credentials: { ...credentials, baseUrl: 'https://github.com/' },
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://api.github.com/repos/acme/payments');
  });

  it('rejects non-GitHub providers and URLs before any HTTP request', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    await expect(readGitHubRepositoryIdentity({
      identity: { ...identity, provider: 'gitlab' } as unknown as GitHubRepositoryIdentityRequest,
      credentials,
    })).rejects.toMatchObject({ name: 'ValidationError' });
    await expect(readGitHubRepositoryIdentity({
      identity: { ...identity, webUrl: 'https://gitlab.example/acme/payments' },
      credentials,
    })).rejects.toMatchObject({ name: 'ValidationError' });
    await expect(readGitHubRepositoryIdentity({
      identity,
      credentials: { ...credentials, baseUrl: 'https://gitlab.example/api/v3' },
    })).rejects.toMatchObject({ name: 'ValidationError' });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a present token that is empty or not a string', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    for (const token of ['', '   ', null, 123, undefined]) {
      await expect(readGitHubRepositoryIdentity({
        identity,
        credentials: { token },
      })).rejects.toMatchObject({
        name: 'ValidationError',
        message: 'github repository read received an invalid token credential',
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects repository identity drift for id, full name, owner, and name', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const variants = [
      { id: 456 },
      { full_name: 'acme/other', name: 'other', html_url: 'https://github.com/acme/other' },
      { owner: { login: 'other' }, full_name: 'other/payments', html_url: 'https://github.com/other/payments' },
      { name: 'other', full_name: 'acme/other', html_url: 'https://github.com/acme/other' },
    ];

    for (const variant of variants) {
      fetchMock.mockReset().mockResolvedValueOnce(jsonResponse(200, repositoryBody(variant)));
      await expect(readGitHubRepositoryIdentity({ identity, credentials }))
        .rejects.toMatchObject({
          name: 'ValidationError',
          message: 'github repository read returned a repository identity mismatch',
        });
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('classifies not-found, forbidden, retryable, and other provider responses', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const cases = [
      { status: 404, kind: 'not_found', retryable: false },
      { status: 403, kind: 'forbidden', retryable: false },
      { status: 429, kind: 'retryable', retryable: true },
      { status: 503, kind: 'retryable', retryable: true },
      { status: 400, kind: 'invalid', retryable: false },
    ] as const;

    for (const testCase of cases) {
      fetchMock.mockReset().mockResolvedValueOnce(jsonResponse(testCase.status, { secret: 'not returned' }));
      await expect(readGitHubRepositoryIdentity({ identity, credentials })).rejects.toEqual(
        expect.objectContaining({
          name: 'GitHubRepositoryError',
          kind: testCase.kind,
          status: testCase.status,
          retryable: testCase.retryable,
        }),
      );
    }
  });

  it('classifies network failures as retryable without exposing the provider error or token', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('network failure github-secret-token'));

    const error = await readGitHubRepositoryIdentity({ identity, credentials })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GitHubRepositoryError);
    expect(error).toMatchObject({
      kind: 'retryable',
      status: null,
      retryable: true,
      message: 'github repository read failed to reach the provider',
    });
    expect((error as Error).message).not.toContain('github-secret-token');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

function repositoryBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 123,
    name: 'payments',
    full_name: 'acme/payments',
    owner: { login: 'acme' },
    html_url: 'https://github.com/acme/payments',
    default_branch: 'main',
    ...overrides,
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
