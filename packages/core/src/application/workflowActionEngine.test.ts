import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationError } from '../errors.js';
import type { Run, Task } from '../types.js';

const mocks = vi.hoisted(() => ({
  appendEvent: vi.fn(),
  recordWorkflowActionRun: vi.fn(),
}));

vi.mock('../events.js', () => ({
  appendEvent: mocks.appendEvent,
}));

vi.mock('../workflowActionRuns.js', () => ({
  recordWorkflowActionRun: mocks.recordWorkflowActionRun,
}));

vi.mock('./publicationOutbox.js', () => ({
  enqueueArtifactPublishJobs: vi.fn(),
}));

import { executeRunFinishedActions } from './workflowActionEngine.js';

describe('executeRunFinishedActions artifact.validate technical scope', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.recordWorkflowActionRun.mockResolvedValue({});
    mocks.appendEvent.mockResolvedValue({});
  });

  it('accepts technical-scope.json when it matches acceptance ids', async () => {
    await expect(executeRunFinishedActions({} as never, {
      projectId: 'project-1',
      task: task(),
      run: run(),
      actor: 'runner-1',
      status: 'succeeded',
      artifacts: [
        { name: 'tech-spec.md', content: '# Tech spec' },
        { name: 'acceptance.json', content: JSON.stringify(acceptance()) },
        { name: 'technical-scope.json', content: JSON.stringify(technicalScope()) },
      ],
      comments: [],
      actions: [{
        type: 'artifact.validate',
        required: ['tech-spec.md', 'acceptance.json', 'technical-scope.json'],
        acceptance: ['acceptance.json'],
      }],
      artifactAdapters: [],
    })).resolves.toMatchObject({ verifyGateFailed: false });

    expect(mocks.recordWorkflowActionRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      actionType: 'artifact.validate',
      status: 'succeeded',
    }));
  });

  it('blocks run finish when technical-scope.json references a missing acceptance id', async () => {
    await expect(executeRunFinishedActions({} as never, {
      projectId: 'project-1',
      task: task(),
      run: run(),
      actor: 'runner-1',
      status: 'succeeded',
      artifacts: [
        { name: 'tech-spec.md', content: '# Tech spec' },
        { name: 'acceptance.json', content: JSON.stringify(acceptance()) },
        {
          name: 'technical-scope.json',
          content: JSON.stringify({
            ...technicalScope(),
            verificationPlan: [{ acceptanceId: 'missing-id', repo: 'api', command: 'pnpm test' }],
          }),
        },
      ],
      comments: [],
      actions: [{
        type: 'artifact.validate',
        required: ['tech-spec.md', 'acceptance.json', 'technical-scope.json'],
        acceptance: ['acceptance.json'],
      }],
      artifactAdapters: [],
    })).rejects.toBeInstanceOf(ValidationError);

    expect(mocks.recordWorkflowActionRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      actionType: 'artifact.validate',
      status: 'failed',
      output: expect.objectContaining({
        artifact: 'technical-scope.json',
        fieldPath: 'verificationPlan[0].acceptanceId',
      }),
    }));
    expect(mocks.appendEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      type: 'workflow.action_failed',
      payload: expect.objectContaining({
        artifact: 'technical-scope.json',
        fieldPath: 'verificationPlan[0].acceptanceId',
      }),
    }));
  });
});

function acceptance() {
  return {
    schemaVersion: 1,
    criteria: [
      {
        id: 'tests-pass',
        description: 'Tests pass.',
        check: { type: 'command', command: 'pnpm test' },
      },
    ],
  };
}

function technicalScope() {
  return {
    schemaVersion: 1,
    affectedRepos: [{ repo: 'api', reason: 'Endpoint change', confidence: 'high' }],
    components: [{ repo: 'api', pathGlob: 'packages/api/**', type: 'backend' }],
    owners: ['platform'],
    reviewers: ['tech-lead'],
    risks: ['Migration drift'],
    noGoZones: ['packages/api/legacy/**'],
    verificationPlan: [{ acceptanceId: 'tests-pass', repo: 'api', command: 'pnpm test' }],
    implementationNotes: 'Keep changes inside packages/api.',
  };
}

function task(): Task {
  const now = new Date('2026-06-29T10:00:00Z');
  return {
    id: 'task-1',
    projectId: 'project-1',
    key: '1',
    title: 'Task',
    description: '',
    state: 'clarify-technical',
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

function run(): Run {
  return {
    id: 'run-1',
    taskId: 'task-1',
    workflow: 'clarify',
    dedupKey: null,
    status: 'running',
    worker: 'runner-1',
    workflowConfig: {},
    agentProfileId: null,
    agentProfileSnapshot: {},
    output: {},
    error: null,
    startedAt: null,
    finishedAt: null,
    createdAt: new Date('2026-06-29T10:00:00Z'),
  };
}
