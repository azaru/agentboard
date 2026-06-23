import { describe, expect, it, vi } from 'vitest';
import type { SyncRuntime } from '@agentboard/core';
import {
  confluenceAdapter,
  confluenceStorageToMarkdown,
  markdownToConfluenceStorage,
  planConfluencePublication,
  syncConfluenceIntegration,
} from './index.js';

describe('confluence document conversion', () => {
  it('converts Confluence storage html to markdown-ish text', () => {
    const storage = '<h1>Runbook</h1><p>Deploy &amp; verify</p><ul><li>Check logs</li><li>Notify team</li></ul>';
    const markdown = confluenceStorageToMarkdown(storage);
    expect(markdown).toContain('# Runbook');
    expect(markdown).toContain('Deploy & verify');
    expect(markdown).toContain('- Check logs');
    expect(markdown).toContain('- Notify team');
  });

  it('converts markdown artifacts to Confluence storage html', () => {
    const storage = markdownToConfluenceStorage('# Refined spec\n\n- one\n- two\n\nShip <carefully>');
    expect(storage).toContain('<h1>Refined spec</h1>');
    expect(storage).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(storage).toContain('<p>Ship &lt;carefully&gt;</p>');
  });
});

describe('confluence publication planning', () => {
  it('exposes publishJob instead of a DB-backed batch processor', () => {
    const artifacts = confluenceAdapter.capabilities.artifacts;
    expect(artifacts?.publishJob).toBeTypeOf('function');
    expect('processPublishJobs' in (artifacts ?? {})).toBe(false);
  });

  it('plans publication without DB access', () => {
    const plan = planConfluencePublication({
      task: {
        taskId: 'task-id',
        taskKey: 'AB-42',
        taskTitle: 'Refine checkout',
        projectId: 'project-id',
      },
      integration: {
        config: {
          publish: {
            spaceKey: 'ENG',
            parentId: '123',
            labels: ['agentboard'],
            artifacts: {
              'refined-spec.md': {
                titleTemplate: '{taskKey}: {taskTitle}',
                publishKeyTemplate: 'task:{taskKey}:refined',
                labels: ['spec'],
              },
            },
          },
        },
      },
      artifact: {
        name: 'refined-spec.md',
        content: '# Spec',
      },
      runId: 'run-id',
    });

    expect(plan).toEqual({
      publishKey: 'task:AB-42:refined',
      title: 'AB-42: Refine checkout',
      spaceKey: 'ENG',
      parentId: '123',
      labels: ['agentboard', 'spec'],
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
});
