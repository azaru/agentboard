import { describe, it, expect, vi } from 'vitest';
import type { SyncRuntime } from '@agentboard/core';
import {
  deriveDeliveryId,
  discoverJiraConfig,
  flattenAdf,
  jiraAdapter,
  normalizeJiraComment,
  normalizeJiraIssueFromSync,
  normalizeJiraSyncComment,
  normalizeJiraIssueFromWebhook,
  normalizeJiraStatusChange,
  syncJiraIntegration,
} from './index.js';

describe('jira webhook capability', () => {
  it('exposes a server-registered webhook handler contract', () => {
    expect(jiraAdapter.capabilities.webhooks).toMatchObject({
      method: 'POST',
      path: '/v1/webhooks/jira',
    });
    expect(jiraAdapter.capabilities.webhooks?.handle).toBeTypeOf('function');
  });
});

describe('jira discovery errors', () => {
  it('returns validation errors for non-json provider responses', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<!doctype html><title>Login</title>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    );

    await expect(discoverJiraConfig(
      { projectKey: 'SCRUM' },
      { baseUrl: 'https://azaru.atlassian.net', email: 'agent@example.test', apiToken: 'token' },
    )).rejects.toMatchObject({
      name: 'ValidationError',
      message: expect.stringContaining('jira project discovery returned invalid JSON'),
    });

    fetchMock.mockRestore();
  });

  it('normalizes a pasted /jira/ base url so the REST path is not nested under /jira', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    await discoverJiraConfig(
      { projectKey: 'AB' },
      { baseUrl: 'https://azaru.atlassian.net/jira/', email: 'agent@example.test', apiToken: 'token' },
    );

    const calledUrl = String(fetchMock.mock.calls[0]![0]);
    expect(calledUrl).toBe('https://azaru.atlassian.net/rest/api/3/project/AB');
    expect(calledUrl).not.toContain('/jira/rest');

    fetchMock.mockRestore();
  });
});

describe('jira catalog capability', () => {
  it('lists projects as selectable options', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({
        isLast: true,
        total: 1,
        values: [{ id: '10000', key: 'SCRUM', name: 'Team Astro' }],
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    );

    const result = await jiraAdapter.capabilities.catalog!.listCatalog({
      resource: 'projects',
      credentials: { baseUrl: 'https://azaru.atlassian.net/jira/', email: 'a@b.test', apiToken: 'tok' },
    });

    expect(result).toEqual({
      resource: 'projects',
      options: [{ value: 'SCRUM', label: 'SCRUM — Team Astro', detail: '10000' }],
    });
    const calledUrl = String(fetchMock.mock.calls[0]![0]);
    expect(calledUrl).toContain('https://azaru.atlassian.net/rest/api/3/project/search');

    fetchMock.mockRestore();
  });
});

describe('jira outbound work item transitions', () => {
  it('moves a Jira issue to the status mapped from the target AgentBoard state', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        fields: { status: { name: 'Business Clarify' } },
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        transitions: [
          { id: '31', name: 'Clarify Technical', to: { name: 'Clarify Technical' } },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await jiraAdapter.capabilities.workItems!.transition!({
      task: {
        id: 'task-1',
        projectId: 'project-1',
        key: '1',
        title: 'Task',
        description: '',
        state: 'clarify-technical',
        metadata: {},
        externalProvider: 'jira',
        externalId: 'SCRUM-5',
        externalDeletedAt: null,
        claimedBy: null,
        leaseExpiresAt: null,
        createdAt: new Date('2026-06-29T10:00:00Z'),
        updatedAt: new Date('2026-06-29T10:00:00Z'),
      },
      from: 'clarify-business',
      to: 'clarify-technical',
      integration: {
        id: 'integration-1',
        projectId: 'project-1',
        provider: 'jira',
        name: 'Jira',
        config: {
          projectKey: 'SCRUM',
          statusMap: {
            'Business Clarify': 'clarify-business',
            'Clarify Technical': 'clarify-technical',
          },
        },
        credentialsRef: null,
        hasCredentials: true,
        enabled: true,
        createdAt: new Date('2026-06-29T10:00:00Z'),
        updatedAt: new Date('2026-06-29T10:00:00Z'),
        project: {
          id: 'project-1',
          slug: 'tickets',
          name: 'tickets',
          organizationId: 'org-1',
          config: { name: 'tickets', initialState: 'intake', doneState: 'done', states: {} },
        },
      },
      credentials: { baseUrl: 'https://azaru.atlassian.net', email: 'a@b.test', apiToken: 'tok' },
    });

    expect(result).toEqual({ action: 'transitioned', externalStatus: 'Clarify Technical' });
    expect(String(fetchMock.mock.calls[0]![0])).toContain('/rest/api/3/issue/SCRUM-5?fields=status');
    expect(String(fetchMock.mock.calls[1]![0])).toContain('/rest/api/3/issue/SCRUM-5/transitions');
    expect(fetchMock.mock.calls[2]![1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ transition: { id: '31' } }),
    });

    fetchMock.mockRestore();
  });

  it('prefers configured status order when multiple Jira statuses map to the same logical state', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        fields: { status: { name: 'Business Clarify' } },
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        transitions: [
          { id: '51', name: 'Ready for Engineering', to: { name: 'Ready for Engineering' } },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await jiraAdapter.capabilities.workItems!.transition!({
      task: {
        id: 'task-1',
        projectId: 'project-1',
        key: '1',
        title: 'Task',
        description: '',
        state: 'ready-to-develop',
        metadata: {},
        externalProvider: 'jira',
        externalId: 'SCRUM-5',
        externalDeletedAt: null,
        claimedBy: null,
        leaseExpiresAt: null,
        createdAt: new Date('2026-06-29T10:00:00Z'),
        updatedAt: new Date('2026-06-29T10:00:00Z'),
      },
      from: 'clarify-technical',
      to: 'ready-to-develop',
      integration: {
        id: 'integration-1',
        projectId: 'project-1',
        provider: 'jira',
        name: 'Jira',
        config: {
          projectKey: 'SCRUM',
          statusMap: {
            'Ready to develop': 'ready-to-develop',
            'Ready for Engineering': 'ready-to-develop',
          },
          statusOrder: ['Ready for Engineering', 'Ready to develop'],
        },
        credentialsRef: null,
        hasCredentials: true,
        enabled: true,
        createdAt: new Date('2026-06-29T10:00:00Z'),
        updatedAt: new Date('2026-06-29T10:00:00Z'),
        project: {
          id: 'project-1',
          slug: 'tickets',
          name: 'tickets',
          organizationId: 'org-1',
          config: { name: 'tickets', initialState: 'intake', doneState: 'done', states: {} },
        },
      },
      credentials: { baseUrl: 'https://azaru.atlassian.net', email: 'a@b.test', apiToken: 'tok' },
    });

    expect(result).toEqual({ action: 'transitioned', externalStatus: 'Ready for Engineering' });
    expect(fetchMock.mock.calls[2]![1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ transition: { id: '51' } }),
    });

    fetchMock.mockRestore();
  });

  it('matches Jira transition status names case-insensitively', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        fields: { status: { name: 'Clarify Technical' } },
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        transitions: [
          { id: '41', name: 'ready to develop', to: { name: 'ready to develop' } },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await jiraAdapter.capabilities.workItems!.transition!({
      task: {
        id: 'task-1',
        projectId: 'project-1',
        key: '1',
        title: 'Task',
        description: '',
        state: 'ready-to-develop',
        metadata: {},
        externalProvider: 'jira',
        externalId: 'SCRUM-5',
        externalDeletedAt: null,
        claimedBy: null,
        leaseExpiresAt: null,
        createdAt: new Date('2026-06-29T10:00:00Z'),
        updatedAt: new Date('2026-06-29T10:00:00Z'),
      },
      from: 'clarify-technical',
      to: 'ready-to-develop',
      integration: {
        id: 'integration-1',
        projectId: 'project-1',
        provider: 'jira',
        name: 'Jira',
        config: {
          projectKey: 'SCRUM',
          statusMap: {
            'Clarify Technical': 'clarify-technical',
            'Ready to develop': 'ready-to-develop',
          },
        },
        credentialsRef: null,
        hasCredentials: true,
        enabled: true,
        createdAt: new Date('2026-06-29T10:00:00Z'),
        updatedAt: new Date('2026-06-29T10:00:00Z'),
        project: {
          id: 'project-1',
          slug: 'tickets',
          name: 'tickets',
          organizationId: 'org-1',
          config: { name: 'tickets', initialState: 'intake', doneState: 'done', states: {} },
        },
      },
      credentials: { baseUrl: 'https://azaru.atlassian.net', email: 'a@b.test', apiToken: 'tok' },
    });

    expect(result).toEqual({ action: 'transitioned', externalStatus: 'Ready to develop' });
    expect(fetchMock.mock.calls[2]![1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify({ transition: { id: '41' } }),
    });

    fetchMock.mockRestore();
  });
});

// ---- Unit: ADF flattening ----

describe('flattenAdf', () => {
  it('extracts text from a simple paragraph doc', () => {
    const doc = {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Hello world' }],
        },
      ],
    };
    expect(flattenAdf(doc)).toBe('Hello world');
  });

  it('joins multiple paragraphs with newlines', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'First paragraph' }],
        },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Second paragraph' }],
        },
      ],
    };
    expect(flattenAdf(doc)).toBe('First paragraph\nSecond paragraph');
  });

  it('handles nested text nodes within a paragraph', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Hello ' },
            { type: 'text', text: 'world' },
          ],
        },
      ],
    };
    expect(flattenAdf(doc)).toBe('Hello world');
  });

  it('returns empty string for doc with no content', () => {
    const doc = { type: 'doc', content: [] };
    expect(flattenAdf(doc)).toBe('');
  });

  it('returns text directly for a text node', () => {
    expect(flattenAdf({ type: 'text', text: 'hi' })).toBe('hi');
  });

  it('returns empty string for a text node with no text field', () => {
    expect(flattenAdf({ type: 'text' })).toBe('');
  });
});

// ---- Unit: delivery ID derivation ----

describe('deriveDeliveryId', () => {
  it('uses comment.id as suffix for comment_created events', () => {
    const body = {
      webhookEvent: 'comment_created',
      issue: { id: '10001' },
      comment: { id: '50001' },
    };
    expect(deriveDeliveryId(body)).toBe('comment_created:10001:50001');
  });

  it('uses changelog.id as suffix for issue_updated with changelog', () => {
    const body = {
      webhookEvent: 'jira:issue_updated',
      issue: { id: '10002' },
      changelog: { id: '99' },
    };
    expect(deriveDeliveryId(body)).toBe('jira:issue_updated:10002:99');
  });

  it('uses issue.fields.updated as suffix when no comment or changelog id', () => {
    const body = {
      webhookEvent: 'jira:issue_created',
      issue: { id: '10003', fields: { updated: '2024-01-01T00:00:00.000Z' } },
    };
    expect(deriveDeliveryId(body)).toBe('jira:issue_created:10003:2024-01-01T00:00:00.000Z');
  });

  it('produces different ids for different comment ids on same issue', () => {
    const base = { webhookEvent: 'comment_created', issue: { id: '10001' } };
    const id1 = deriveDeliveryId({ ...base, comment: { id: '1' } });
    const id2 = deriveDeliveryId({ ...base, comment: { id: '2' } });
    expect(id1).not.toBe(id2);
  });

  it('returns null when no stable identifier is available', () => {
    // Empty body has no comment.id, changelog.id, or fields.updated → unstable
    const id = deriveDeliveryId({});
    expect(id).toBeNull();
  });
});

describe('jira normalizers', () => {
  it('normalizes issue fields from webhook payloads', () => {
    const body = {
      issue: {
        key: 'AB-1',
        fields: {
          project: { key: 'AB' },
          summary: 'Build auth',
          status: { name: 'In Progress' },
          description: {
            type: 'doc',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'Line one' }] },
              { type: 'paragraph', content: [{ type: 'text', text: 'Line two' }] },
            ],
          },
        },
      },
    };

    expect(normalizeJiraIssueFromWebhook(body)).toEqual({
      key: 'AB-1',
      projectKey: 'AB',
      title: 'Build auth',
      description: 'Line one\nLine two',
      statusName: 'In Progress',
    });
  });

  it('normalizes sync issues with string descriptions', () => {
    expect(normalizeJiraIssueFromSync({
      key: 'AB-2',
      fields: {
        summary: 'Wire billing',
        status: { name: 'Done' },
        description: 'Plain text',
      },
    })).toEqual({
      key: 'AB-2',
      title: 'Wire billing',
      description: 'Plain text',
      statusName: 'Done',
    });
  });

  it('normalizes the auto-implement Jira label into task automation metadata', () => {
    const expectedMetadata = {
      automation: {
        autoImplement: true,
        source: {
          provider: 'jira',
          kind: 'label',
          value: 'agentboard:auto-implement',
        },
      },
    };

    expect(normalizeJiraIssueFromSync({
      key: 'AB-3',
      fields: {
        summary: 'Ship it',
        status: { name: 'Ready for Dev' },
        labels: ['triaged', 'agentboard:auto-implement'],
      },
    }).metadata).toEqual(expectedMetadata);

    expect(normalizeJiraIssueFromWebhook({
      issue: {
        key: 'AB-4',
        fields: {
          summary: 'Ship webhook',
          status: { name: 'Ready for Dev' },
          labels: ['agentboard:auto-implement'],
        },
      },
    }).metadata).toEqual(expectedMetadata);

    expect(normalizeJiraIssueFromSync({
      key: 'AB-alias',
      fields: {
        summary: 'Alias label',
        status: { name: 'Ready for Dev' },
        labels: ['agentboard-auto-implement'],
      },
    }).metadata?.automation.source.value).toBe('agentboard-auto-implement');

    expect(normalizeJiraIssueFromSync({
      key: 'AB-5',
      fields: {
        summary: 'Manual',
        status: { name: 'Ready for Dev' },
        labels: ['triaged'],
      },
    }).metadata).toBeUndefined();
  });

  it('extracts status changes and comment metadata', () => {
    expect(normalizeJiraStatusChange({
      changelog: {
        items: [
          { field: 'assignee', toString: 'Mina' },
          { field: 'status', toString: 'Review' },
        ],
      },
    })).toBe('Review');

    expect(normalizeJiraComment({
      comment: {
        id: 'comment-1',
        author: { displayName: 'Human' },
        body: '[agentboard] mirrored',
      },
    })).toEqual({
      author: 'Human',
      body: '[agentboard] mirrored',
      echo: true,
      externalCommentId: 'comment-1',
    });

    expect(normalizeJiraSyncComment({
      id: 99,
      author: { displayName: 'Reviewer' },
      body: 'Looks good',
    })).toEqual({
      author: 'Reviewer',
      body: 'Looks good',
      echo: false,
      externalCommentId: '99',
    });
  });
});

describe('jira comment mirror capability', () => {
  it('selects integration by Jira project key without DB access', () => {
    const task = {
      externalProvider: 'jira',
      externalId: 'AB-123',
    } as never;
    const integration = {
      id: 'jira-ab',
      config: { projectKey: 'AB' },
      project: { id: 'project-1' },
    };
    const other = {
      id: 'jira-xy',
      config: { projectKey: 'XY' },
      project: { id: 'project-1' },
    };

    expect(jiraAdapter.capabilities.comments?.selectIntegration?.({
      task,
      integrations: [other, integration] as never,
    })?.id).toBe('jira-ab');
  });
});

describe('jira sync capability', () => {
  it('reconciles through SyncRuntime instead of DB access', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ issues: [], total: 0, startAt: 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
    const runtime = {
      transaction: vi.fn(async (operation: (runtime: SyncRuntime) => Promise<unknown>) => operation(runtime as SyncRuntime)),
      workItems: {
        upsert: vi.fn(),
        move: vi.fn(),
        alignState: vi.fn(),
        restore: vi.fn(),
        delete: vi.fn(),
        list: vi.fn(async () => []),
        recordEvent: vi.fn(),
      },
      comments: {
        addExternal: vi.fn(),
      },
      documentation: {
        upsert: vi.fn(),
        markMissingDeleted: vi.fn(),
        updateSyncState: vi.fn(),
        recordEvent: vi.fn(),
      },
    } as unknown as SyncRuntime & { transaction: ReturnType<typeof vi.fn>; workItems: { list: ReturnType<typeof vi.fn>; recordEvent: ReturnType<typeof vi.fn> } };

    try {
      const result = await syncJiraIntegration(runtime, {
        id: 'jira-1',
        provider: 'jira',
        name: 'Jira',
        projectId: 'project-1',
        config: { projectKey: 'AB', statusMap: { Done: 'done' } },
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
            initialState: 'todo',
            doneState: 'done',
            states: { todo: {}, done: {} },
          },
        },
      } as never, {
        baseUrl: 'https://jira.example.test',
        email: 'bot@example.test',
        apiToken: 'token',
      }, 'tester');

      expect(result.scanned).toBe(0);
      expect(runtime.transaction).toHaveBeenCalledTimes(1);
      expect(runtime.workItems.list).toHaveBeenCalledWith({
        scope: { projectId: 'project-1' },
        provider: 'jira',
      });
      expect(runtime.workItems.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
        type: 'integration.sync_completed',
      }));
      expect(result.commentsImported).toBe(0);
      expect(result.commentsDeduplicated).toBe(0);
      expect(result.commentsSkipped).toBe(0);
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('imports human Jira comments during manual sync and deduplicates by external comment id', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        issues: [
          {
            key: 'AB-1',
            fields: {
              summary: 'Clarify billing flow',
              description: 'Need answer',
              status: { name: 'Todo' },
            },
          },
        ],
        total: 1,
        startAt: 0,
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        comments: [
          {
            id: 'comment-1',
            author: { displayName: 'Human' },
            body: 'Use monthly invoices',
          },
          {
            id: 'comment-1',
            author: { displayName: 'Human' },
            body: 'Use monthly invoices',
          },
        ],
        total: 2,
        startAt: 0,
        maxResults: 100,
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }));
    const runtime = {
      transaction: vi.fn(async (operation: (runtime: SyncRuntime) => Promise<unknown>) => operation(runtime as SyncRuntime)),
      workItems: {
        upsert: vi.fn(async () => ({
          action: 'unchanged',
          task: {
            id: 'task-1',
            projectId: 'project-1',
            key: '1',
            title: 'Clarify billing flow',
            description: 'Need answer',
            state: 'todo',
            metadata: {},
            externalProvider: 'jira',
            externalId: 'AB-1',
            externalDeletedAt: null,
            claimedBy: null,
            leaseExpiresAt: null,
            createdAt: new Date('2026-06-29T10:00:00Z'),
            updatedAt: new Date('2026-06-29T10:00:00Z'),
          },
        })),
        move: vi.fn(),
        alignState: vi.fn(),
        restore: vi.fn(),
        delete: vi.fn(),
        list: vi.fn(async () => []),
        recordEvent: vi.fn(),
      },
      comments: {
        addExternal: vi.fn()
          .mockResolvedValueOnce({ action: 'added', task: { key: '1' } })
          .mockResolvedValueOnce({ action: 'deduplicated', task: { key: '1' } }),
      },
      documentation: {
        upsert: vi.fn(),
        markMissingDeleted: vi.fn(),
        updateSyncState: vi.fn(),
        recordEvent: vi.fn(),
      },
    } as unknown as SyncRuntime & {
      comments: { addExternal: ReturnType<typeof vi.fn> };
      workItems: { upsert: ReturnType<typeof vi.fn>; list: ReturnType<typeof vi.fn>; recordEvent: ReturnType<typeof vi.fn> };
      transaction: ReturnType<typeof vi.fn>;
    };

    try {
      const result = await syncJiraIntegration(runtime, {
        id: 'jira-1',
        provider: 'jira',
        name: 'Jira',
        projectId: 'project-1',
        config: { projectKey: 'AB', statusMap: { Todo: 'todo' } },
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
            initialState: 'todo',
            doneState: 'done',
            states: { todo: {}, done: {} },
          },
        },
      } as never, {
        baseUrl: 'https://jira.example.test',
        email: 'bot@example.test',
        apiToken: 'token',
      }, 'tester');

      expect(runtime.comments.addExternal).toHaveBeenNthCalledWith(1, expect.objectContaining({
        provider: 'jira',
        externalId: 'AB-1',
        author: 'Human',
        body: 'Use monthly invoices',
        externalCommentId: 'comment-1',
      }));
      expect(String(fetchMock.mock.calls[1]?.[0])).toContain('/rest/api/3/issue/AB-1/comment?');
      expect(result.commentsImported).toBe(1);
      expect(result.commentsDeduplicated).toBe(1);
      expect(result.commentsSkipped).toBe(0);
      expect(runtime.workItems.recordEvent).toHaveBeenCalledWith(expect.objectContaining({
        payload: expect.objectContaining({
          commentsImported: 1,
          commentsDeduplicated: 1,
          commentsSkipped: 0,
        }),
      }));
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('infers ready-to-develop during manual sync when Jira status display differs from statusMap key', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        issues: [
          {
            key: 'AB-READY',
            fields: {
              summary: 'Implement opted in task',
              description: 'Ready in Jira',
              status: { name: 'Ready to develop' },
              labels: ['agentboard:auto-implement'],
            },
          },
        ],
        total: 1,
        startAt: 0,
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        comments: [],
        total: 0,
        startAt: 0,
        maxResults: 100,
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }));
    const runtime = {
      transaction: vi.fn(async (operation: (runtime: SyncRuntime) => Promise<unknown>) => operation(runtime as SyncRuntime)),
      workItems: {
        upsert: vi.fn(async (input: { state: string; metadata?: unknown }) => ({
          action: 'created',
          task: {
            id: 'task-ready',
            projectId: 'project-1',
            key: '2',
            title: 'Implement opted in task',
            description: 'Ready in Jira',
            state: input.state,
            metadata: input.metadata ?? {},
            externalProvider: 'jira',
            externalId: 'AB-READY',
            externalDeletedAt: null,
            claimedBy: null,
            leaseExpiresAt: null,
            createdAt: new Date('2026-06-29T10:00:00Z'),
            updatedAt: new Date('2026-06-29T10:00:00Z'),
          },
        })),
        move: vi.fn(),
        alignState: vi.fn(),
        restore: vi.fn(),
        delete: vi.fn(),
        list: vi.fn(async () => []),
        recordEvent: vi.fn(),
      },
      comments: {
        addExternal: vi.fn(),
      },
      documentation: {
        upsert: vi.fn(),
        markMissingDeleted: vi.fn(),
        updateSyncState: vi.fn(),
        recordEvent: vi.fn(),
      },
    } as unknown as SyncRuntime & {
      workItems: { upsert: ReturnType<typeof vi.fn> };
      transaction: ReturnType<typeof vi.fn>;
    };

    try {
      await syncJiraIntegration(runtime, {
        id: 'jira-1',
        provider: 'jira',
        name: 'Jira',
        projectId: 'project-1',
        config: { projectKey: 'AB', statusMap: { 'Ready for Dev': 'ready-to-develop' } },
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
            initialState: 'intake',
            doneState: 'done',
            states: { intake: {}, 'ready-to-develop': {}, done: {} },
          },
        },
      } as never, {
        baseUrl: 'https://jira.example.test',
        email: 'bot@example.test',
        apiToken: 'token',
      }, 'tester');

      expect(runtime.workItems.upsert).toHaveBeenCalledWith(expect.objectContaining({
        externalId: 'AB-READY',
        state: 'ready-to-develop',
        metadata: {
          automation: {
            autoImplement: true,
            source: { provider: 'jira', kind: 'label', value: 'agentboard:auto-implement' },
          },
        },
      }));
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('skips AgentBoard echo comments during manual sync', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({
        issues: [
          {
            key: 'AB-2',
            fields: {
              summary: 'Clarify deployment',
              description: 'Need answer',
              status: { name: 'Todo' },
            },
          },
        ],
        total: 1,
        startAt: 0,
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        comments: [
          {
            id: 'comment-echo',
            author: { displayName: 'AgentBoard' },
            body: '[agentboard] agent: please confirm environment',
          },
        ],
        total: 1,
        startAt: 0,
        maxResults: 100,
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }));
    const runtime = {
      transaction: vi.fn(async (operation: (runtime: SyncRuntime) => Promise<unknown>) => operation(runtime as SyncRuntime)),
      workItems: {
        upsert: vi.fn(async () => ({
          action: 'created',
          task: {
            id: 'task-2',
            projectId: 'project-1',
            key: '2',
            title: 'Clarify deployment',
            description: 'Need answer',
            state: 'todo',
            metadata: {},
            externalProvider: 'jira',
            externalId: 'AB-2',
            externalDeletedAt: null,
            claimedBy: null,
            leaseExpiresAt: null,
            createdAt: new Date('2026-06-29T10:00:00Z'),
            updatedAt: new Date('2026-06-29T10:00:00Z'),
          },
        })),
        move: vi.fn(),
        alignState: vi.fn(),
        restore: vi.fn(),
        delete: vi.fn(),
        list: vi.fn(async () => []),
        recordEvent: vi.fn(),
      },
      comments: {
        addExternal: vi.fn(),
      },
      documentation: {
        upsert: vi.fn(),
        markMissingDeleted: vi.fn(),
        updateSyncState: vi.fn(),
        recordEvent: vi.fn(),
      },
    } as unknown as SyncRuntime & {
      comments: { addExternal: ReturnType<typeof vi.fn> };
      workItems: { upsert: ReturnType<typeof vi.fn>; list: ReturnType<typeof vi.fn>; recordEvent: ReturnType<typeof vi.fn> };
      transaction: ReturnType<typeof vi.fn>;
    };

    try {
      const result = await syncJiraIntegration(runtime, {
        id: 'jira-1',
        provider: 'jira',
        name: 'Jira',
        projectId: 'project-1',
        config: { projectKey: 'AB', statusMap: { Todo: 'todo' } },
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
            initialState: 'todo',
            doneState: 'done',
            states: { todo: {}, done: {} },
          },
        },
      } as never, {
        baseUrl: 'https://jira.example.test',
        email: 'bot@example.test',
        apiToken: 'token',
      }, 'tester');

      expect(runtime.comments.addExternal).not.toHaveBeenCalled();
      expect(result.commentsImported).toBe(0);
      expect(result.commentsDeduplicated).toBe(0);
      expect(result.commentsSkipped).toBe(1);
    } finally {
      fetchMock.mockRestore();
    }
  });
});
