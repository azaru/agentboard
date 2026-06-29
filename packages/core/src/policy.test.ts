import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from './types.js';

const mocks = vi.hoisted(() => ({
  createPendingRun: vi.fn(),
  appendEvent: vi.fn(),
}));

vi.mock('./runs.js', () => ({
  createPendingRun: mocks.createPendingRun,
}));

vi.mock('./events.js', () => ({
  appendEvent: mocks.appendEvent,
}));

import { maybeResumeClarificationFromComment } from './policy.js';

describe('maybeResumeClarificationFromComment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createPendingRun.mockResolvedValue({ id: 'resume-run' });
    mocks.appendEvent.mockResolvedValue({ id: 'event-answer' });
  });

  it('creates a resume run with correlation evidence for a human comment on a waiting run', async () => {
    const tx = txWithResults(
      { rows: [runRow({ workflow_config: { audience: 'business' } })] },
      { rows: [] },
    );

    await maybeResumeClarificationFromComment(tx as never, task(), {
      eventId: 'event-1',
      author: 'alice',
      body: 'The answer is yes',
      externalId: 'jira-comment-1',
    });

    expect(mocks.createPendingRun).toHaveBeenCalledWith(tx, expect.objectContaining({
      task: task(),
      workflow: 'clarify',
      dedupKey: 'task-1:run-waiting:clarify:resume',
      workflowConfig: {
        audience: 'business',
        resume_from: 'run-waiting',
        clarification_thread_id: 'task-1:clarify',
      },
      eventPayload: {
        resumeFrom: 'run-waiting',
        threadId: 'task-1:clarify',
        commentEventId: 'event-1',
        commentId: null,
        commentExternalId: 'jira-comment-1',
        commentAuthor: 'alice',
        correlation: {
          type: 'external_comment',
          reason: 'human_comment_on_waiting_run',
        },
      },
    }));
    expect(mocks.appendEvent).toHaveBeenCalledWith(tx, {
      type: 'clarification.question_answered',
      projectId: 'project-1',
      taskId: 'task-1',
      runId: 'resume-run',
      actor: 'alice',
      payload: {
        threadId: 'task-1:clarify',
        answeredCommentId: 'event-1',
        answeredCommentEventId: 'event-1',
        answeredCommentExternalId: 'jira-comment-1',
        resumeRunId: 'resume-run',
      },
    });
  });

  it('does not inspect runs or resume for automated comment authors', async () => {
    const tx = txWithResults();

    await maybeResumeClarificationFromComment(tx as never, task(), {
      eventId: 'event-1',
      author: 'github-prs-adapter',
      body: 'noise',
    });
    await maybeResumeClarificationFromComment(tx as never, task(), {
      eventId: 'event-2',
      author: 'renovate[bot]',
      body: 'noise',
    });

    expect(tx.query).not.toHaveBeenCalled();
    expect(mocks.createPendingRun).not.toHaveBeenCalled();
  });

  it('does not resume AgentBoard echo comments', async () => {
    const tx = txWithResults();

    await maybeResumeClarificationFromComment(tx as never, task(), {
      eventId: 'event-1',
      author: 'alice',
      body: '  [AgentBoard] worker: mirrored question',
    });

    expect(tx.query).not.toHaveBeenCalled();
    expect(mocks.createPendingRun).not.toHaveBeenCalled();
  });

  it('does not resume when the latest run is not waiting on a human', async () => {
    const tx = txWithResults({ rows: [runRow({ status: 'succeeded' })] });

    await maybeResumeClarificationFromComment(tx as never, task(), {
      eventId: 'event-1',
      author: 'alice',
      body: 'The answer is yes',
    });

    expect(mocks.createPendingRun).not.toHaveBeenCalled();
  });

  it('does not create a second resume while one is pending for the same waiting run', async () => {
    const tx = txWithResults(
      { rows: [runRow()] },
      { rows: [{ id: 'resume-pending' }] },
    );

    await maybeResumeClarificationFromComment(tx as never, task(), {
      eventId: 'event-2',
      author: 'bob',
      body: 'Additional answer',
    });

    expect(tx.query).toHaveBeenCalledTimes(2);
    expect(mocks.createPendingRun).not.toHaveBeenCalled();
  });
});

function txWithResults(...results: Array<{ rows: unknown[] }>) {
  return {
    query: vi.fn(async () => results.shift() ?? { rows: [] }),
  };
}

function runRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'run-waiting',
    workflow: 'clarify',
    status: 'waiting_on_human',
    workflow_config: {},
    agent_profile_id: 'profile-1',
    agent_profile_snapshot: { key: 'business-clarifier' },
    ...overrides,
  };
}

function task(): Task {
  const now = new Date('2026-06-29T10:00:00Z');
  return {
    id: 'task-1',
    projectId: 'project-1',
    key: '1',
    title: 'Clarify task',
    description: '',
    state: 'clarify-business',
    metadata: {},
    externalProvider: null,
    externalId: null,
    externalDeletedAt: null,
    claimedBy: null,
    leaseExpiresAt: null,
    createdAt: now,
    updatedAt: now,
  };
}
