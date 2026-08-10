import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyJiraIssuePatch,
  computeJiraIssueSnapshotHash,
  jiraWorkspaceRemoteLinkGlobalId,
  JiraProviderError,
  JiraIssueRevisionConflictError,
  readJiraIssueSnapshot,
  upsertJiraWorkspaceLink,
} from './index.js';

const identity = {
  provider: 'jira' as const,
  siteUrl: 'https://acme.atlassian.net',
  projectKey: 'APP',
  issueKey: 'APP-1',
  issueId: '1001',
};

const locator = {
  provider: 'jira' as const,
  siteUrl: identity.siteUrl,
  projectKey: identity.projectKey,
  issueKey: identity.issueKey,
};

const credentials = {
  baseUrl: 'https://acme.atlassian.net/jira/',
  email: 'agent@example.test',
  apiToken: 'secret-token',
};

const description = {
  version: 1 as const,
  type: 'doc' as const,
  content: [{
    type: 'paragraph',
    content: [{ type: 'text', text: 'The payment must be idempotent.' }],
  }],
};

describe('Jira product-reset capability', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('normalizes the base URL, maps ADF/custom fields, and hashes deterministically', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, jiraIssueBody()))
      .mockResolvedValueOnce(jsonResponse(200, jiraIssueBody()));

    const first = await readJiraIssueSnapshot({ locator, credentials });
    const second = await readJiraIssueSnapshot({ locator, credentials });

    expect(first.fields.description).toEqual(description);
    expect(first.fields.labels).toEqual(['payments', 'mvp']);
    expect(first.fields.customFields).toEqual({
      customfield_10001: { risk: 'low', owners: ['payments'] },
      customfield_10002: true,
    });
    expect(first.identity).toEqual(identity);
    expect(first.revision.revision).toBe('2026-08-10T10:00:00.000+0000');
    expect(first.revision.updatedAt).toBe('2026-08-10T10:00:00.000Z');
    expect(first.revision.hash).toBe(second.revision.hash);
    expect(first.revision.hash).toBe(computeJiraIssueSnapshotHash(first));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://acme.atlassian.net/rest/api/3/issue/APP-1?fields=*all',
      'https://acme.atlassian.net/rest/api/3/issue/APP-1?fields=*all',
    ]);
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({
      headers: expect.objectContaining({
        Accept: 'application/json',
        Authorization: expect.stringMatching(/^Basic /),
      }),
    }));
  });

  it('rejects site, project, issue-id, and issue-key mismatches before returning a snapshot', async () => {
    await expect(readJiraIssueSnapshot({
      locator: { ...locator, siteUrl: 'https://other.atlassian.net' },
      credentials,
    })).rejects.toMatchObject({
      name: 'ValidationError',
      message: expect.stringContaining('site mismatch'),
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, { ...jiraIssueBody(), key: 'OTHER-1' }))
      .mockResolvedValueOnce(jsonResponse(200, {
        ...jiraIssueBody(),
        id: '9999',
        fields: { ...jiraIssueBody().fields, project: { key: 'OTHER' } },
      }));

    await expect(readJiraIssueSnapshot({ locator: { ...locator, issueId: identity.issueId }, credentials })).rejects.toMatchObject({
      name: 'ValidationError',
      message: expect.stringContaining('identity mismatch'),
    });
    await expect(readJiraIssueSnapshot({ locator, credentials })).rejects.toMatchObject({
      name: 'ValidationError',
      message: expect.stringContaining('identity mismatch'),
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('upserts one stable workspace remote link without writing a Jira comment', async () => {
    const workspaceUrl = 'https://agentboard.example.test/ui/sessions/session-1';
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, jiraIssueBody()))
      .mockResolvedValueOnce(jsonResponse(201, { id: 1 }));

    const result = await upsertJiraWorkspaceLink({
      identity,
      credentials,
      sessionId: 'session-1',
      workspaceUrl,
    });

    const globalId = jiraWorkspaceRemoteLinkGlobalId('session-1', workspaceUrl);
    expect(result).toEqual({ globalId, workspaceUrl });
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(
      'https://acme.atlassian.net/rest/api/3/issue/APP-1/remotelink',
    );
    expect(String(fetchMock.mock.calls[1]?.[0])).not.toContain('/comment');
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      globalId,
      application: { type: 'com.agentboard', name: 'AgentBoard' },
      relationship: 'AgentBoard workspace',
      object: {
        url: workspaceUrl,
        title: 'AgentBoard workspace',
        summary: 'Collaborative workspace for APP-1',
      },
    });
  });

  it('rejects non-http workspace URLs before contacting Jira', async () => {
    expect(() => jiraWorkspaceRemoteLinkGlobalId('session-1', 'http://agentboard.example.test/ui')).not.toThrow();
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    await expect(upsertJiraWorkspaceLink({
      identity,
      credentials,
      sessionId: 'session-1',
      workspaceUrl: 'javascript:alert(1)',
    })).rejects.toMatchObject({
      name: 'ValidationError',
      message: 'jira issue link received an invalid workspace URL',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('applies an allowed patch and returns a revision-bearing snapshot after re-read', async () => {
    const current = jiraIssueBody({ updated: '2026-08-10T10:00:00.000+0000' });
    const updated = jiraIssueBody({
      summary: 'Payments must be idempotent',
      labels: ['payments', 'refined'],
      updated: '2026-08-10T10:01:00.000+0000',
      customfield_10003: 'ready',
    });
    const currentSnapshot = await snapshotWithoutFetch(current);
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, current))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(jsonResponse(200, updated));

    const result = await applyJiraIssuePatch({
      identity,
      credentials,
      expectedRevision: currentSnapshot.revision,
      patch: {
        summary: 'Payments must be idempotent',
        description,
        labels: ['payments', 'refined'],
        customFields: { customfield_10003: 'ready' },
      },
    });

    expect(result.outcome).toBe('applied');
    expect(result.snapshot.revision.hash).toMatch(/^sha256:/);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://acme.atlassian.net/rest/api/3/issue/APP-1?fields=*all',
      'https://acme.atlassian.net/rest/api/3/issue/APP-1',
      'https://acme.atlassian.net/rest/api/3/issue/APP-1?fields=*all',
    ]);
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe('PUT');
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      fields: {
        summary: 'Payments must be idempotent',
        description,
        labels: ['payments', 'refined'],
        customfield_10003: 'ready',
      },
    });
  });

  it('returns already_applied on retry drift when all patched values are present', async () => {
    const current = jiraIssueBody({ summary: 'Already refined', updated: '2026-08-10T10:02:00.000+0000' });
    const currentSnapshot = await snapshotWithoutFetch(current);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, current));

    const result = await applyJiraIssuePatch({
      identity,
      credentials,
      expectedRevision: { revision: 'stale', hash: 'sha256:stale' },
      patch: { summary: 'Already refined' },
    });

    expect(result).toEqual({ outcome: 'already_applied', snapshot: currentSnapshot });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws a typed drift conflict and never overwrites a changed Jira issue', async () => {
    const current = jiraIssueBody({ summary: 'Changed by a human', updated: '2026-08-10T10:03:00.000+0000' });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, current));

    await expect(applyJiraIssuePatch({
      identity,
      credentials,
      expectedRevision: { revision: 'stale', hash: 'sha256:stale' },
      patch: { summary: 'Agent rewrite' },
    })).rejects.toBeInstanceOf(JiraIssueRevisionConflictError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uses action-specific provider errors without leaking response bodies', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(503, { secret: 'do-not-leak' }));
    await expect(readJiraIssueSnapshot({ locator, credentials })).rejects.toMatchObject({
      name: 'JiraProviderError',
      action: 'read',
      status: 503,
      retryable: true,
      message: 'jira issue read failed with HTTP 503',
    });

    fetchMock.mockResolvedValueOnce(jsonResponse(200, jiraIssueBody()))
      .mockResolvedValueOnce(jsonResponse(502, { secret: 'do-not-leak' }));
    await expect(upsertJiraWorkspaceLink({
      identity,
      credentials,
      sessionId: 'session-1',
      workspaceUrl: 'https://agentboard.example.test/ui/sessions/session-1',
    })).rejects.toMatchObject({
      name: 'JiraProviderError',
      action: 'link',
      status: 502,
      retryable: true,
      message: 'jira issue link failed with HTTP 502',
    });

    fetchMock.mockResolvedValueOnce(jsonResponse(200, jiraIssueBody()))
      .mockResolvedValueOnce(jsonResponse(500, { secret: 'do-not-leak' }));
    const snapshot = await snapshotWithoutFetch(jiraIssueBody());
    await expect(applyJiraIssuePatch({
      identity,
      credentials,
      expectedRevision: snapshot.revision,
      patch: { summary: 'Updated' },
    })).rejects.toMatchObject({
      name: 'JiraProviderError',
      action: 'update',
      status: 500,
      retryable: true,
      message: 'jira issue update failed with HTTP 500',
    });
  });

  it('classifies rate limits, client errors, and network failures safely', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(429, { secret: 'do-not-leak' }));
    await expect(readJiraIssueSnapshot({ locator, credentials })).rejects.toEqual(
      expect.objectContaining({
        name: 'JiraProviderError',
        action: 'read',
        status: 429,
        retryable: true,
      }),
    );

    fetchMock.mockReset().mockResolvedValueOnce(jsonResponse(400, { secret: 'do-not-leak' }));
    await expect(readJiraIssueSnapshot({ locator, credentials })).rejects.toEqual(
      expect.objectContaining({
        name: 'JiraProviderError',
        action: 'read',
        status: 400,
        retryable: false,
      }),
    );

    fetchMock.mockReset().mockRejectedValueOnce(new Error('network secret'));
    const networkError = await readJiraIssueSnapshot({ locator, credentials }).catch((error: unknown) => error);
    expect(networkError).toBeInstanceOf(JiraProviderError);
    expect(networkError).toMatchObject({
      name: 'JiraProviderError',
      action: 'read',
      status: null,
      retryable: true,
      message: 'jira issue read failed to reach the provider',
    });
  });
});

async function snapshotWithoutFetch(payload: ReturnType<typeof jiraIssueBody>) {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, payload));
  const snapshot = await readJiraIssueSnapshot({ locator, credentials });
  fetchMock.mockRestore();
  return snapshot;
}

function jiraIssueBody(overrides: {
  id?: string;
  key?: string;
  summary?: string;
  labels?: string[];
  updated?: string;
  customfield_10001?: unknown;
  customfield_10002?: unknown;
  customfield_10003?: unknown;
} = {}) {
  const fields = {
    project: { key: identity.projectKey },
    summary: overrides.summary ?? 'Payments',
    description,
    labels: overrides.labels ?? ['payments', 'mvp'],
    updated: overrides.updated ?? '2026-08-10T10:00:00.000+0000',
    status: { name: 'To Do' },
    customfield_10001: overrides.customfield_10001 ?? { risk: 'low', owners: ['payments'] },
    customfield_10002: overrides.customfield_10002 ?? true,
    ...(overrides.customfield_10003 !== undefined
      ? { customfield_10003: overrides.customfield_10003 }
      : {}),
  };
  return {
    id: overrides.id ?? identity.issueId,
    key: overrides.key ?? identity.issueKey,
    fields,
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
