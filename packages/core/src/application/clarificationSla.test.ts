import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  addComment: vi.fn(),
  appendEvent: vi.fn(),
  enqueueCommentMirrorJobsForComment: vi.fn(),
  getProjectTask: vi.fn(),
}));

vi.mock('../comments.js', () => ({
  addComment: mocks.addComment,
}));

vi.mock('../events.js', () => ({
  appendEvent: mocks.appendEvent,
}));

vi.mock('../tasks.js', () => ({
  getProjectTask: mocks.getProjectTask,
}));

vi.mock('./commentMirroring.js', () => ({
  enqueueCommentMirrorJobsForComment: mocks.enqueueCommentMirrorJobsForComment,
}));

import {
  clarifySlaDurationSeconds,
  listProjectClarificationSlaItems,
  processClarificationSlaBreaches,
} from './clarificationSla.js';

const openedAt = new Date('2026-06-25T09:00:00.000Z');
const now = new Date('2026-06-25T12:00:00.000Z');

describe('clarification SLA', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.appendEvent.mockResolvedValue({});
    mocks.getProjectTask.mockResolvedValue(task());
    mocks.addComment.mockImplementation(async (_db, _ref, comment) => ({
      id: String(comment.externalId),
      taskId: 'task-1',
      author: comment.author,
      body: comment.body,
      externalId: comment.externalId,
      createdAt: now,
    }));
    mocks.enqueueCommentMirrorJobsForComment.mockResolvedValue([{ id: 'mirror-1', provider: 'jira' }]);
  });

  it('parses narrow SLA durations', () => {
    expect(clarifySlaDurationSeconds('30m')).toBe(1800);
    expect(clarifySlaDurationSeconds('2h')).toBe(7200);
    expect(clarifySlaDurationSeconds('1d')).toBe(86400);
    expect(clarifySlaDurationSeconds(45)).toBe(45);
    expect(clarifySlaDurationSeconds('soon')).toBeNull();
  });

  it('projects open clarification age, expected owner, and SLA status', async () => {
    const db = {
      query: vi.fn(async () => ({ rows: [openClarificationRow({ runId: 'run-1' })] })),
    };

    const items = await listProjectClarificationSlaItems(db as never, {
      projectId: 'project-1',
      now,
    });

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      taskKey: '1',
      expectedOwner: 'product',
      ageSeconds: 10800,
      warnAfterSeconds: 3600,
      escalateAfterSeconds: 7200,
      status: 'escalated',
      openedRunId: 'run-1',
    });
  });

  it('emits one breach/comment per opened run even when thread id is reused', async () => {
    const client = txClient({ existingBreaches: [] });
    const pool = poolWithRows([
      openClarificationRow({ runId: 'run-1' }),
      openClarificationRow({ runId: 'run-2' }),
    ], client);

    const result = await processClarificationSlaBreaches(pool as never, {
      now,
      commentAdapters: [{ provider: 'jira', capabilities: { comments: {} } }] as never,
    });

    expect(result).toMatchObject({ scanned: 2, breached: 2, commentsCreated: 2 });
    expect(mocks.addComment).toHaveBeenCalledTimes(2);
    expect(mocks.addComment.mock.calls.map(call => call[2].externalId)).toEqual([
      'agentboard:clarification-sla:run-1:escalate',
      'agentboard:clarification-sla:run-2:escalate',
    ]);
    expect(mocks.appendEvent.mock.calls.map(call => call[1].payload.openedRunId)).toEqual(['run-1', 'run-2']);
    expect(mocks.enqueueCommentMirrorJobsForComment).toHaveBeenCalledTimes(2);
  });

  it('does not duplicate an already-breached opened run', async () => {
    const client = txClient({ existingBreaches: ['breach-1'] });
    const pool = poolWithRows([openClarificationRow({ runId: 'run-1' })], client);

    const result = await processClarificationSlaBreaches(pool as never, {
      now,
      commentAdapters: [] as never,
    });

    expect(result).toMatchObject({ scanned: 1, breached: 0, commentsCreated: 0 });
    expect(mocks.addComment).not.toHaveBeenCalled();
    expect(mocks.appendEvent).not.toHaveBeenCalled();
  });
});

function poolWithRows(rows: unknown[], client: { query: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> }) {
  return {
    query: vi.fn(async () => ({ rows })),
    connect: vi.fn(async () => client),
  };
}

function txClient(input: { existingBreaches: string[] }) {
  return {
    query: vi.fn(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes("type = 'clarification.sla_breached'")) {
        const id = input.existingBreaches.shift();
        return { rows: id ? [{ id }] : [] };
      }
      return { rows: [] };
    }),
    release: vi.fn(),
  };
}

function openClarificationRow(input: { runId: string }) {
  return {
    project_id: 'project-1',
    task_id: 'task-1',
    task_key: '1',
    task_title: 'Clarify billing',
    task_state: 'clarify-business',
    run_id: input.runId,
    occurred_at: openedAt,
    payload: {
      runId: input.runId,
      threadId: 'task-1:clarify',
      workflow: 'clarify',
      audience: 'business',
      requiredRole: 'product',
      question: 'Who approves billing copy?',
    },
    workflow_config: {
      states: {
        'clarify-business': {
          clarifySla: {
            warnAfter: '1h',
            escalateAfter: '2h',
            notify: { comment: true },
          },
        },
      },
    },
  };
}

function task() {
  return {
    id: 'task-1',
    projectId: 'project-1',
    key: '1',
    title: 'Clarify billing',
    description: '',
    state: 'clarify-business',
    metadata: {},
    externalProvider: 'jira',
    externalId: 'AB-1',
    externalDeletedAt: null,
    claimedBy: null,
    leaseExpiresAt: null,
    createdAt: openedAt,
    updatedAt: openedAt,
  };
}
