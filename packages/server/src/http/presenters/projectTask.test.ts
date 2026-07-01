import { describe, expect, it } from 'vitest';
import type {
  Comment as CoreComment,
  ContextDoc as CoreContextDoc,
  Run as CoreRun,
  Task as CoreTask,
} from '@agentboard/core';
import {
  toClarificationThreadAnswerResultDto,
  toClarificationThreadProjectionDto,
  toCommentDto,
  toContextDocDto,
  toProjectTaskDto,
  toTaskRunSummaryDto,
} from './projectTask.js';

const task = {
  id: 'task-1',
  projectId: 'project-1',
  key: 'SOFT-1',
  title: 'Implement API',
  description: 'Use contract DTOs.',
  state: 'in-progress',
  metadata: {
    automation: {
      autoImplement: true,
      source: { provider: 'jira', kind: 'label', value: 'agentboard:auto-implement' },
    },
  },
  externalProvider: 'jira',
  externalId: 'SOFT-1',
  externalDeletedAt: null,
  claimedBy: 'worker-1',
  leaseExpiresAt: new Date('2026-06-30T10:10:00.000Z'),
  createdAt: new Date('2026-06-30T09:00:00.000Z'),
  updatedAt: new Date('2026-06-30T09:30:00.000Z'),
} satisfies CoreTask;

const run = {
  id: 'run-1',
  taskId: 'task-1',
  task: { key: 'SOFT-1', projectId: 'project-1' },
  workflow: 'implement',
  dedupKey: null,
  status: 'running',
  worker: 'worker-1',
  workflowConfig: { repo: 'api' },
  agentProfileId: null,
  agentProfileSnapshot: { key: 'implementer' },
  output: {},
  error: null,
  startedAt: new Date('2026-06-30T09:31:00.000Z'),
  finishedAt: null,
  createdAt: new Date('2026-06-30T09:30:00.000Z'),
} satisfies CoreRun;

describe('project task presenters', () => {
  it('converts tasks with detail fields to canonical contract DTOs', () => {
    expect(toProjectTaskDto({ id: 'project-1' }, task, {
      context: [{
        name: 'acceptance.json',
        version: 1,
        content: '{}',
        createdBy: 'worker-1',
        createdAt: new Date('2026-06-30T09:05:00.000Z'),
      }],
      runs: [run],
    })).toMatchObject({
      id: 'task-1',
      projectId: 'project-1',
      leaseExpiresAt: '2026-06-30T10:10:00.000Z',
      createdAt: '2026-06-30T09:00:00.000Z',
      context: [{ createdAt: '2026-06-30T09:05:00.000Z' }],
      runs: [{ createdAt: '2026-06-30T09:30:00.000Z' }],
    });
  });

  it('converts task subresources to canonical contract DTOs', () => {
    expect(toTaskRunSummaryDto(run).startedAt).toBe('2026-06-30T09:31:00.000Z');

    expect(toContextDocDto({
      name: 'tech-spec.md',
      version: 2,
      content: 'spec',
      createdBy: 'worker-1',
      createdAt: new Date('2026-06-30T09:10:00.000Z'),
    } satisfies CoreContextDoc).createdAt).toBe('2026-06-30T09:10:00.000Z');

    expect(toCommentDto({
      id: 'comment-1',
      taskId: 'task-1',
      author: 'admin',
      body: 'Looks good.',
      externalId: null,
      createdAt: new Date('2026-06-30T09:20:00.000Z'),
    } satisfies CoreComment).createdAt).toBe('2026-06-30T09:20:00.000Z');
  });

  it('converts clarification thread projections and answer results', () => {
    const thread = {
      threadId: 'task-1:clarify',
      status: 'open',
      workflow: 'clarify',
      agentProfileKey: 'business-clarifier',
      audience: 'business',
      question: 'Which billing region?',
      askedBy: 'worker-1',
      answeredBy: null,
      openedByRunId: 'run-1',
      closedByRunId: null,
      askedCommentId: 'comment-question',
      answeredCommentId: null,
      openedAt: new Date('2026-06-30T09:25:00.000Z'),
      answeredAt: null,
    } as const;

    expect(toClarificationThreadProjectionDto({
      taskKey: 'SOFT-1',
      openThread: thread,
      threads: [thread],
    }).openThread?.openedAt).toBe('2026-06-30T09:25:00.000Z');

    expect(toClarificationThreadAnswerResultDto({
      comment: {
        id: 'comment-answer',
        taskId: 'task-1',
        author: 'worker-1',
        body: 'Use EMEA.',
        externalId: null,
        createdAt: new Date('2026-06-30T09:30:00.000Z'),
      },
      projection: {
        taskKey: 'SOFT-1',
        openThread: null,
        threads: [{
          ...thread,
          status: 'answered',
          answeredBy: 'worker-1',
          closedByRunId: 'run-2',
          answeredCommentId: 'comment-answer',
          answeredAt: new Date('2026-06-30T09:30:00.000Z'),
        }],
      },
    }).comment?.createdAt).toBe('2026-06-30T09:30:00.000Z');
  });
});
