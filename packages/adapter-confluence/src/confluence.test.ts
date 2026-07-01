import { describe, expect, it, vi } from 'vitest';
import type { SyncRuntime } from '@agentboard/core';
import {
  confluenceAdapter,
  discoverConfluenceConfig,
  publishConfluenceJob,
  syncConfluenceIntegration,
} from './index.js';

describe('confluence discovery errors', () => {
  it('returns validation errors for non-json provider responses', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<!doctype html><title>Login</title>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    );

    await expect(discoverConfluenceConfig(
      { spaces: ['SD'] },
      { baseUrl: 'https://azaru.atlassian.net', email: 'agent@example.test', apiToken: 'token' },
    )).rejects.toMatchObject({
      name: 'ValidationError',
      message: expect.stringContaining('confluence spaces returned invalid JSON'),
    });

    fetchMock.mockRestore();
  });

  it('normalizes a pasted /wiki/ base url so the spaces path is not doubled', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ results: [{ id: '1', key: 'AB' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await discoverConfluenceConfig(
      { spaces: ['AB'] },
      { baseUrl: 'https://azaru.atlassian.net/wiki/', email: 'agent@example.test', apiToken: 'token' },
    );

    const calledUrl = String(fetchMock.mock.calls[0]![0]);
    expect(calledUrl).toContain('https://azaru.atlassian.net/wiki/api/v2/spaces?');
    expect(calledUrl).not.toContain('/wiki/wiki');

    fetchMock.mockRestore();
  });
});

describe('confluence catalog capability', () => {
  const credentials = { baseUrl: 'https://azaru.atlassian.net/wiki/', email: 'a@b.test', apiToken: 'tok' };

  it('lists spaces as selectable options', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ results: [{ id: '1', key: 'SD', name: 'Software Development' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const result = await confluenceAdapter.capabilities.catalog!.listCatalog({ resource: 'spaces', credentials });

    expect(result.options).toEqual([{ value: 'SD', label: 'SD — Software Development', detail: undefined }]);

    fetchMock.mockRestore();
  });

  it('lists pages as selectable parent options', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const href = String(url);
      if (href.includes('/wiki/api/v2/spaces')) {
        return new Response(JSON.stringify({ results: [{ id: 'space-1', key: 'SD', name: 'Software Development' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (href.includes('/wiki/api/v2/pages?')) {
        return new Response(JSON.stringify({
          results: [{ id: 'page-1', title: 'Platform ADRs', _links: { webui: '/spaces/SD/pages/page-1' } }],
        }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: href }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    });

    const result = await confluenceAdapter.capabilities.catalog!.listCatalog({
      resource: 'pages',
      params: { spaceKey: 'SD' },
      credentials,
    });

    expect(result.options).toEqual([{
      value: 'page-1',
      label: 'Platform ADRs',
      detail: 'https://azaru.atlassian.net/wiki/spaces/SD/pages/page-1',
    }]);

    fetchMock.mockRestore();
  });

  it('requires spaceKey for page cataloging', async () => {
    await expect(confluenceAdapter.capabilities.catalog!.listCatalog({
      resource: 'pages',
      credentials,
    })).rejects.toMatchObject({
      name: 'ValidationError',
      message: 'confluence catalog pages requires params.spaceKey',
    });
  });
});

describe('confluence sync capability', () => {
  it('syncs documents through SyncRuntime instead of DB access', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const href = String(url);
      if (href.includes('/wiki/api/v2/spaces')) {
        return new Response(JSON.stringify({
          results: [{ id: 'space-1', key: 'ENG', name: 'Engineering' }],
          _links: {},
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (href.includes('/wiki/api/v2/pages?')) {
        return new Response(JSON.stringify({
          results: [{ id: 'page-1', title: 'Runbook', version: { number: 2, createdAt: '2026-06-01T00:00:00.000Z' } }],
          _links: {},
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (href.includes('/wiki/api/v2/pages/page-1')) {
        return new Response(JSON.stringify({
          id: 'page-1',
          title: 'Runbook',
          version: { number: 2, createdAt: '2026-06-01T00:00:00.000Z' },
          body: { storage: { value: '<h1>Runbook</h1>' } },
          labels: { results: [{ name: 'agentboard' }] },
          _links: { webui: '/wiki/spaces/ENG/pages/page-1' },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: href }), { status: 404, headers: { 'content-type': 'application/json' } });
    });
    const runtime = {
      transaction: vi.fn(),
      workItems: {
        upsert: vi.fn(),
        move: vi.fn(),
        alignState: vi.fn(),
        restore: vi.fn(),
        delete: vi.fn(),
        list: vi.fn(),
        recordEvent: vi.fn(),
      },
      documentation: {
        upsert: vi.fn(async input => input),
        markMissingDeleted: vi.fn(async () => 0),
        updateSyncState: vi.fn(),
        recordEvent: vi.fn(),
      },
    } as unknown as SyncRuntime & {
      documentation: {
        upsert: ReturnType<typeof vi.fn>;
        markMissingDeleted: ReturnType<typeof vi.fn>;
        updateSyncState: ReturnType<typeof vi.fn>;
        recordEvent: ReturnType<typeof vi.fn>;
      };
    };

    try {
      const result = await syncConfluenceIntegration(runtime, {
        id: 'confluence-1',
        provider: 'confluence',
        name: 'Confluence',
        projectId: 'project-1',
        config: { spaces: ['ENG'], labels: ['agentboard'] },
        credentialsRef: null,
        hasCredentials: true,
        enabled: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        project: {
          id: 'project-1',
          slug: 'project',
          name: 'Project',
          organizationId: 'org-1',
          config: {
            name: 'project',
            initialState: 'todo',
            doneState: 'done',
            states: { todo: {}, done: {} },
          },
        },
      } as never, {
        baseUrl: 'https://confluence.example.test',
        email: 'bot@example.test',
        apiToken: 'token',
      }, 'tester');

      expect(result.upserted).toBe(1);
      expect(runtime.documentation.upsert).toHaveBeenCalledWith(expect.objectContaining({
        projectId: 'project-1',
        integrationId: 'confluence-1',
        externalId: 'page-1',
        title: 'Runbook',
      }));
      expect(runtime.documentation.markMissingDeleted).toHaveBeenCalledWith('confluence-1', ['page-1']);
      expect(runtime.documentation.updateSyncState).toHaveBeenCalledWith('confluence-1', expect.objectContaining({
        cursor: null,
      }));
      expect(runtime.documentation.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
        type: 'documentation.synced',
      }));
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('syncs valid ADRs and records invalid ADR sync issues', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const href = String(url);
      if (href.includes('/wiki/api/v2/spaces')) {
        return new Response(JSON.stringify({
          results: [{ id: 'space-1', key: 'ENG', name: 'Engineering' }],
          _links: {},
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (href.includes('/wiki/api/v2/pages?')) {
        return new Response(JSON.stringify({
          results: [
            { id: 'adr-1', title: 'ADR valid', version: { number: 3, createdAt: '2026-06-01T00:00:00.000Z' } },
            { id: 'adr-bad', title: 'ADR invalid', version: { number: 1, createdAt: '2026-06-01T00:00:00.000Z' } },
          ],
          _links: {},
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (href.includes('/wiki/api/v2/pages/adr-1')) {
        return new Response(JSON.stringify({
          id: 'adr-1',
          title: 'ADR valid',
          version: { number: 3, createdAt: '2026-06-01T00:00:00.000Z' },
          body: { storage: { value: [
            '<p>Key: adr-valid</p>',
            '<p>Status: accepted</p>',
            '<p>Decision type: architecture</p>',
            '<p>Areas: memory, confluence</p>',
            '<h2>Context</h2><p>Need canonical decisions.</p>',
            '<h2>Decision</h2><p>Sync ADRs from Confluence.</p>',
          ].join('') } },
          labels: { results: [{ name: 'agentboard-adr' }] },
          _links: { webui: '/wiki/spaces/ENG/pages/adr-1' },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (href.includes('/wiki/api/v2/pages/adr-bad')) {
        return new Response(JSON.stringify({
          id: 'adr-bad',
          title: 'ADR invalid',
          version: { number: 1, createdAt: '2026-06-01T00:00:00.000Z' },
          body: { storage: { value: '<p>Status: accepted</p>' } },
          labels: { results: [{ name: 'agentboard-adr' }] },
          _links: { webui: '/wiki/spaces/ENG/pages/adr-bad' },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ error: href }), { status: 404, headers: { 'content-type': 'application/json' } });
    });
    const runtime = {
      transaction: vi.fn(),
      workItems: {
        upsert: vi.fn(),
        move: vi.fn(),
        alignState: vi.fn(),
        restore: vi.fn(),
        delete: vi.fn(),
        list: vi.fn(),
        recordEvent: vi.fn(),
      },
      documentation: {
        upsert: vi.fn(async input => input),
        upsertDecision: vi.fn(async input => input),
        markMissingDeleted: vi.fn(async () => 0),
        markMissingDecisionsDeleted: vi.fn(async () => 0),
        updateSyncState: vi.fn(),
        recordIssue: vi.fn(async input => input),
        resolveIssue: vi.fn(),
        resolveStaleIssues: vi.fn(async () => 0),
        recordEvent: vi.fn(),
      },
    } as unknown as SyncRuntime & {
      documentation: {
        upsertDecision: ReturnType<typeof vi.fn>;
        markMissingDecisionsDeleted: ReturnType<typeof vi.fn>;
        recordIssue: ReturnType<typeof vi.fn>;
        resolveIssue: ReturnType<typeof vi.fn>;
        resolveStaleIssues: ReturnType<typeof vi.fn>;
      };
    };

    try {
      const result = await syncConfluenceIntegration(runtime, {
        id: 'confluence-1',
        provider: 'confluence',
        name: 'Confluence',
        projectId: 'project-1',
        config: {
          spaces: ['ENG'],
          labels: ['agentboard'],
          decisionSync: { enabled: true, labels: ['agentboard-adr'] },
        },
        credentialsRef: null,
        hasCredentials: true,
        enabled: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        project: {
          id: 'project-1',
          slug: 'project',
          name: 'Project',
          organizationId: 'org-1',
          config: {
            name: 'project',
            initialState: 'todo',
            doneState: 'done',
            states: { todo: {}, done: {} },
          },
        },
      } as never, {
        baseUrl: 'https://confluence.example.test',
        email: 'bot@example.test',
        apiToken: 'token',
      }, 'tester');

      expect(result.decisionUpserted).toBe(1);
      expect(result.decisionSkipped).toBe(1);
      expect(result.issues).toBe(1);
      expect(runtime.documentation.upsertDecision).toHaveBeenCalledWith(expect.objectContaining({
        externalId: 'adr-1',
        key: 'adr-valid',
        status: 'accepted',
        decisionType: 'architecture',
        areaKeys: ['memory', 'confluence'],
      }));
      expect(runtime.documentation.recordIssue).toHaveBeenCalledWith(expect.objectContaining({
        externalId: 'adr-bad',
        sourceType: 'decision',
        severity: 'error',
        message: 'Invalid ADR template',
      }));
      expect(runtime.documentation.markMissingDecisionsDeleted).toHaveBeenCalledWith('confluence-1', ['adr-1']);
    } finally {
      fetchMock.mockRestore();
    }
  });
});

describe('confluence publish capability', () => {
  it('normalizes a pasted /wiki/ base url when publishing a new page', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const href = String(url);
      if (href.includes('/wiki/api/v2/spaces')) {
        return new Response(JSON.stringify({ results: [{ id: 'space-1', key: 'ENG', name: 'Engineering' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (href.endsWith('/wiki/api/v2/pages') && init?.method === 'POST') {
        return new Response(JSON.stringify({
          id: 'page-99',
          title: 'Runbook',
          version: { number: 1, createdAt: '2026-06-01T00:00:00.000Z' },
          _links: { webui: '/spaces/ENG/pages/page-99' },
        }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: href }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    });

    try {
      const result = await publishConfluenceJob({
        job: {
          artifactName: 'runbook',
          artifactContent: '# Runbook\nHello',
          labels: ['agentboard'],
          parentId: 'parent-1',
          publishKey: 'runbook',
          runId: 'run-1',
          spaceKey: 'ENG',
          title: 'Runbook',
        } as never,
        credentials: {
          baseUrl: 'https://azaru.atlassian.net/wiki/',
          email: 'agent@example.test',
          apiToken: 'token',
        },
      });

      expect(String(fetchMock.mock.calls[0]![0])).toContain('https://azaru.atlassian.net/wiki/api/v2/spaces?');
      expect(String(fetchMock.mock.calls[1]![0])).toBe('https://azaru.atlassian.net/wiki/api/v2/pages');
      expect(String(fetchMock.mock.calls[1]![0])).not.toContain('/wiki/wiki');
      expect(JSON.parse(String(fetchMock.mock.calls[1]![1]?.body))).toEqual({
        spaceId: 'space-1',
        status: 'current',
        title: 'Runbook',
        body: { representation: 'storage', value: '<h1>Runbook</h1><p>Hello</p>' },
        parentId: 'parent-1',
      });
      expect(result).toMatchObject({
        externalId: 'page-99',
        url: 'https://azaru.atlassian.net/wiki/spaces/ENG/pages/page-99',
      });
    } finally {
      fetchMock.mockRestore();
    }
  });
});
