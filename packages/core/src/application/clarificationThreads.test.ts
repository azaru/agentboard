import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError } from '../errors.js';
import type { Comment, EventRow, Task } from '../types.js';

const mocks = vi.hoisted(() => ({
  addComment: vi.fn(),
  listEvents: vi.fn(),
  getProjectTask: vi.fn(),
}));

vi.mock('../comments.js', () => ({
  addComment: mocks.addComment,
}));

vi.mock('../events.js', () => ({
  listEvents: mocks.listEvents,
}));

vi.mock('./taskUseCases.js', () => ({
  getProjectTask: mocks.getProjectTask,
}));

import {
  answerClarificationThread,
  getClarificationThreadProjection,
} from './clarificationThreads.js';

describe('clarification thread projection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getProjectTask.mockResolvedValue(task());
    mocks.addComment.mockResolvedValue(comment());
  });

  it('projects a pending clarification from question_opened events only', async () => {
    mocks.listEvents.mockResolvedValue([
      event({
        id: 'event-1',
        type: 'clarification.question_opened',
        runId: 'run-waiting',
        actor: 'runner-1',
        occurredAt: new Date('2026-06-29T10:00:00Z'),
        payload: {
          threadId: 'task-1:clarify',
          runId: 'run-waiting',
          workflow: 'clarify',
          agentProfileKey: 'business-clarifier',
          audience: 'business',
          question: 'Which billing region should we use?',
          askedCommentId: 'comment-question',
        },
      }),
    ]);

    const projection = await getClarificationThreadProjection({} as never, ref());

    expect(mocks.listEvents).toHaveBeenCalledWith(expect.anything(), {
      projectId: 'project-1',
      taskKey: '1',
      limit: 1000,
    });
    expect(projection.openThread).toMatchObject({
      threadId: 'task-1:clarify',
      status: 'open',
      workflow: 'clarify',
      agentProfileKey: 'business-clarifier',
      audience: 'business',
      question: 'Which billing region should we use?',
      askedBy: 'runner-1',
      answeredBy: null,
      openedByRunId: 'run-waiting',
      closedByRunId: null,
      askedCommentId: 'comment-question',
      answeredCommentId: null,
      openedAt: new Date('2026-06-29T10:00:00Z'),
      answeredAt: null,
    });
    expect(projection.threads).toHaveLength(1);
  });

  it('projects an answered clarification from question_answered events', async () => {
    mocks.listEvents.mockResolvedValue([
      event({
        id: 'event-1',
        type: 'clarification.question_opened',
        runId: 'run-waiting',
        actor: 'runner-1',
        occurredAt: new Date('2026-06-29T10:00:00Z'),
        payload: {
          threadId: 'task-1:clarify',
          runId: 'run-waiting',
          workflow: 'clarify',
          question: 'Which billing region should we use?',
          askedCommentId: 'comment-question',
        },
      }),
      event({
        id: 'event-2',
        type: 'clarification.question_answered',
        runId: 'run-resume',
        actor: 'alice',
        occurredAt: new Date('2026-06-29T10:05:00Z'),
        payload: {
          threadId: 'task-1:clarify',
          answeredCommentId: 'event-answer',
          resumeRunId: 'run-resume',
        },
      }),
    ]);

    const projection = await getClarificationThreadProjection({} as never, ref());

    expect(projection.openThread).toBeNull();
    expect(projection.threads).toEqual([
      expect.objectContaining({
        threadId: 'task-1:clarify',
        status: 'answered',
        question: 'Which billing region should we use?',
        askedBy: 'runner-1',
        answeredBy: 'alice',
        openedByRunId: 'run-waiting',
        closedByRunId: 'run-resume',
        askedCommentId: 'comment-question',
        answeredCommentId: 'event-answer',
        openedAt: new Date('2026-06-29T10:00:00Z'),
        answeredAt: new Date('2026-06-29T10:05:00Z'),
      }),
    ]);
  });

  it('rejects answers for missing or closed clarification threads', async () => {
    mocks.listEvents.mockResolvedValue([
      event({
        type: 'clarification.question_opened',
        payload: { threadId: 'task-1:clarify', question: 'Question?' },
      }),
      event({
        type: 'clarification.question_answered',
        actor: 'alice',
        payload: { threadId: 'task-1:clarify', answeredCommentId: 'event-answer' },
      }),
    ]);

    await expect(answerClarificationThread({} as never, {
      ...ref(),
      threadId: 'task-1:clarify',
      body: 'Already answered',
      author: 'bob',
    })).rejects.toBeInstanceOf(ConflictError);

    await expect(answerClarificationThread({} as never, {
      ...ref(),
      threadId: 'task-1:missing',
      body: 'No thread',
      author: 'bob',
    })).rejects.toBeInstanceOf(ConflictError);

    expect(mocks.addComment).not.toHaveBeenCalled();
  });

  it('writes answers as comments and returns the refreshed projection', async () => {
    mocks.listEvents
      .mockResolvedValueOnce([
        event({
          type: 'clarification.question_opened',
          payload: { threadId: 'task-1:clarify', question: 'Question?' },
        }),
      ])
      .mockResolvedValueOnce([
        event({
          type: 'clarification.question_opened',
          payload: { threadId: 'task-1:clarify', question: 'Question?' },
        }),
        event({
          type: 'clarification.question_answered',
          actor: 'alice',
          payload: {
            threadId: 'task-1:clarify',
            answeredCommentId: 'event-answer',
            resumeRunId: 'run-resume',
          },
        }),
      ]);

    const result = await answerClarificationThread({} as never, {
      ...ref(),
      threadId: 'task-1:clarify',
      body: 'Use EMEA billing.',
      author: 'alice',
      externalId: 'jira-comment-1',
    });

    expect(mocks.addComment).toHaveBeenCalledWith(expect.anything(), ref(), {
      author: 'alice',
      body: 'Use EMEA billing.',
      externalId: 'jira-comment-1',
    });
    expect(result.comment).toEqual(comment());
    expect(result.projection.openThread).toBeNull();
    expect(result.projection.threads[0]).toMatchObject({
      threadId: 'task-1:clarify',
      status: 'answered',
      answeredBy: 'alice',
      answeredCommentId: 'event-answer',
      closedByRunId: 'run-resume',
    });
  });
});

function ref() {
  return {
    projectId: 'project-1',
    taskKey: '1',
  };
}

function task(): Task {
  const now = new Date('2026-06-29T09:00:00Z');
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

function comment(): Comment {
  return {
    id: 'comment-answer',
    taskId: 'task-1',
    author: 'alice',
    body: 'Use EMEA billing.',
    externalId: 'jira-comment-1',
    createdAt: new Date('2026-06-29T10:05:00Z'),
  };
}

function event(overrides: Partial<EventRow>): EventRow {
  return {
    id: 'event-1',
    occurredAt: new Date('2026-06-29T10:00:00Z'),
    type: 'comment.added',
    projectId: 'project-1',
    taskId: 'task-1',
    runId: null,
    actor: 'system',
    payload: {},
    ...overrides,
  };
}
