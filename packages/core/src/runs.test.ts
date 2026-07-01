import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentProfileSnapshot, Task } from './types.js';

const mocks = vi.hoisted(() => ({
  appendEvent: vi.fn(),
  resolveAgentProfileForTask: vi.fn(),
}));

vi.mock('./events.js', () => ({
  appendEvent: mocks.appendEvent,
}));

vi.mock('./agentProfiles.js', () => ({
  resolveAgentProfileForTask: mocks.resolveAgentProfileForTask,
}));

import { createPendingRun } from './runs.js';

describe('createPendingRun agent profile selection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.appendEvent.mockResolvedValue(undefined);
  });

  it('uses an explicit agentProfile payload without resolving another profile', async () => {
    const db = dbForInsert();
    const snapshot = agentProfileSnapshot({ key: 'explicit-profile', capability: 'implement' });

    const run = await createPendingRun(db as never, {
      task: task(),
      workflow: 'implement',
      agentProfile: {
        profileId: 'profile-explicit',
        snapshot,
      },
    });

    expect(run).not.toBeNull();
    expect(mocks.resolveAgentProfileForTask).not.toHaveBeenCalled();
    expect(mocks.appendEvent).toHaveBeenCalledWith(db, expect.objectContaining({
      type: 'run.created',
      payload: expect.objectContaining({
        agentProfile: 'explicit-profile',
        capability: 'implement',
      }),
    }));
  });

  it('uses the explicit agentProfileKey when provided', async () => {
    const db = dbForInsert();
    mocks.resolveAgentProfileForTask.mockResolvedValue({
      profileId: 'profile-explicit',
      snapshot: agentProfileSnapshot({ key: 'explicit-key', capability: 'clarify' }),
    });

    await createPendingRun(db as never, {
      task: task(),
      workflow: 'clarify',
      agentProfileKey: 'explicit-key',
    });

    expect(mocks.resolveAgentProfileForTask).toHaveBeenCalledWith(db, 'task-1', 'clarify', 'explicit-key');
  });

  it('defaults to workflow-key resolution when no explicit profile is provided', async () => {
    const db = dbForInsert();
    mocks.resolveAgentProfileForTask.mockResolvedValue({
      profileId: null,
      snapshot: agentProfileSnapshot({ key: 'implement', capability: 'implement' }),
    });

    await createPendingRun(db as never, {
      task: task(),
      workflow: 'implement',
    });

    expect(mocks.resolveAgentProfileForTask).toHaveBeenCalledWith(db, 'task-1', 'implement');
    expect(mocks.appendEvent).toHaveBeenCalledWith(db, expect.objectContaining({
      payload: expect.not.objectContaining({
        agentProfileRouting: expect.anything(),
      }),
    }));
  });
});

function dbForInsert() {
  return {
    query: vi.fn().mockResolvedValue({
      rows: [runRow()],
    }),
  };
}

function runRow() {
  return {
    id: 'run-1',
    task_id: 'task-1',
    workflow: 'implement',
    dedup_key: null,
    status: 'pending',
    worker: null,
    workflow_config: {},
    agent_profile_id: 'profile-1',
    agent_profile_snapshot: {},
    output: null,
    error: null,
    started_at: null,
    finished_at: null,
    created_at: new Date('2026-06-30T10:00:00Z'),
  };
}

function task(): Pick<Task, 'id' | 'projectId' | 'key' | 'title' | 'description' | 'state'> {
  return {
    id: 'task-1',
    projectId: 'project-1',
    key: '1',
    title: 'Implement profile selection',
    description: '',
    state: 'ready',
  };
}

function agentProfileSnapshot(overrides: Partial<AgentProfileSnapshot>): AgentProfileSnapshot {
  return {
    id: 'profile-1',
    key: 'implement',
    name: 'Implement',
    capability: 'implement',
    capabilities: ['implement'],
    executorKey: 'codex-cli',
    executorConfig: {},
    promptTemplate: 'Follow the workflow.',
    modelConfig: {},
    ...overrides,
  };
}
