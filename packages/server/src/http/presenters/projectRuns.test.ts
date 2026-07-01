import { describe, expect, it } from 'vitest';
import type {
  Run as CoreRun,
  RunWorkItem as CoreRunWorkItem,
  Task as CoreTask,
} from '@agentboard/core';
import {
  toPendingRunDto,
  toRunDetailDto,
  toWorkItemDto,
} from './projectRuns.js';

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

const task = {
  id: 'task-1',
  projectId: 'project-1',
  key: 'SOFT-1',
  title: 'Implement API',
  description: '',
  state: 'in-progress',
  metadata: {},
  externalProvider: null,
  externalId: null,
  externalDeletedAt: null,
  claimedBy: 'worker-1',
  leaseExpiresAt: null,
  createdAt: new Date('2026-06-30T09:00:00.000Z'),
  updatedAt: new Date('2026-06-30T09:30:00.000Z'),
} satisfies CoreTask;

describe('project run presenters', () => {
  it('converts run detail and list entries to canonical contract DTOs', () => {
    expect(toRunDetailDto(run).startedAt).toBe('2026-06-30T09:31:00.000Z');
    expect(toPendingRunDto(run).task.projectId).toBe('project-1');
  });

  it('converts work items with nested task, comments, context, and previous runs', () => {
    const dto = toWorkItemDto({
      run,
      task,
      workflowConfig: { repo: 'api' },
      agentProfileSnapshot: { key: 'implementer' },
      contextDocs: [{
        name: 'acceptance.json',
        version: 1,
        content: '{}',
        createdBy: 'worker-1',
        createdAt: new Date('2026-06-30T09:05:00.000Z'),
      }],
      contextEvidence: [],
      documentation: [],
      comments: [{
        id: 'comment-1',
        taskId: 'task-1',
        author: 'admin',
        body: 'Proceed.',
        externalId: null,
        createdAt: new Date('2026-06-30T09:10:00.000Z'),
      }],
      conversation: [],
      previousRuns: [run],
    } satisfies CoreRunWorkItem, 'project-1');

    expect(dto.run.createdAt).toBe('2026-06-30T09:30:00.000Z');
    expect(dto.task.createdAt).toBe('2026-06-30T09:00:00.000Z');
    expect(dto.contextDocs[0]?.createdAt).toBe('2026-06-30T09:05:00.000Z');
    expect(dto.comments[0]?.createdAt).toBe('2026-06-30T09:10:00.000Z');
    expect(dto.previousRuns[0]?.createdAt).toBe('2026-06-30T09:30:00.000Z');
  });
});
