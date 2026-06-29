import { describe, expect, it, vi } from 'vitest';
import {
  contextSourcesForWorkflow,
  isBuiltInContextSource,
} from '@agentboard/core';
import { agentboardContextAdapter } from './adapters/agentboard-context.js';

describe('context source helpers', () => {
  it('reads unique context sources from workflow config', () => {
    expect(contextSourcesForWorkflow({
      context_sources: [
        'task.description',
        'project.docs',
        'project.docs',
        'similar_tasks',
        '',
        42,
      ],
    })).toEqual(['task.description', 'project.docs', 'similar_tasks']);
  });

  it('treats task description and context docs as built-ins', () => {
    expect(isBuiltInContextSource('task.description')).toBe(true);
    expect(isBuiltInContextSource('context.refined-spec')).toBe(true);
    expect(isBuiltInContextSource('project.docs')).toBe(false);
    expect(isBuiltInContextSource('similar_tasks')).toBe(false);
  });

  it('agentboard context adapter gathers through runtime ports', async () => {
    const findSimilar = vi.fn(async () => [{
      sourceKey: 'similar_tasks',
      provider: 'agentboard-context',
      kind: 'task' as const,
      title: 'AB-1: Prior task',
      content: 'Prior context',
    }]);
    const gathered = await agentboardContextAdapter.capabilities.contextSources!.gather({
      runtime: {
        docs: { search: vi.fn() },
        tasks: { findSimilar },
        decisions: { search: vi.fn() },
        events: { append: vi.fn() },
        credentials: { get: vi.fn() },
        cache: { get: vi.fn(), set: vi.fn() },
      },
      projectId: 'project-id',
      task: { id: 'task-id', projectId: 'project-id', key: 'AB-2', title: 'Task', description: '', state: 'todo', metadata: {}, externalProvider: null, externalId: null, externalDeletedAt: null, claimedBy: null, leaseExpiresAt: null, createdAt: new Date(), updatedAt: new Date() },
      run: { id: 'run-id', taskId: 'task-id', workflow: 'clarify', dedupKey: null, status: 'pending', worker: null, workflowConfig: {}, agentProfileId: null, agentProfileSnapshot: {}, output: {}, error: null, startedAt: null, finishedAt: null, createdAt: new Date() },
      source: 'similar_tasks',
      query: 'billing retry',
      limit: 3,
      workflowConfig: {},
      agentProfileSnapshot: {},
      contextDocs: [],
      comments: [],
      previousRuns: [],
    });

    expect(findSimilar).toHaveBeenCalledWith({
      projectId: 'project-id',
      task: expect.objectContaining({ key: 'AB-2' }),
      query: 'billing retry',
      limit: 3,
    });
    expect(gathered).toHaveLength(1);
  });
});
