import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextEvidence, Run, Task } from '../types.js';

const mocks = vi.hoisted(() => ({
  getRun: vi.fn(),
  listRuns: vi.fn(),
  getProjectTask: vi.fn(),
  getContext: vi.fn(),
  listComments: vi.fn(),
  getRunContextEvidenceSnapshot: vi.fn(),
  createRunContextEvidenceSnapshot: vi.fn(),
  loadStableContextSourceState: vi.fn(),
  stableContextHash: vi.fn(),
  contextSourcesForWorkflow: vi.fn(),
  gatherContextEvidence: vi.fn(),
  documentationFromEvidence: vi.fn(),
  selectContextEvidence: vi.fn(),
  appendEvent: vi.fn(),
  workflowActionContextForTask: vi.fn(),
  contextPrepareSources: vi.fn(),
  decisionCheckAreas: vi.fn(),
  recordWorkItemActions: vi.fn(),
}));

vi.mock('../runs.js', () => ({
  createPendingRun: vi.fn(),
  finishRun: vi.fn(),
  getRun: mocks.getRun,
  listRuns: mocks.listRuns,
  startRun: vi.fn(),
}));

vi.mock('../tasks.js', () => ({
  getProjectTask: mocks.getProjectTask,
}));

vi.mock('../context.js', () => ({
  attachContext: vi.fn(),
  getContext: mocks.getContext,
}));

vi.mock('../comments.js', () => ({
  addComment: vi.fn(),
  listComments: mocks.listComments,
}));

vi.mock('../runContextEvidenceSnapshots.js', () => ({
  createRunContextEvidenceSnapshot: mocks.createRunContextEvidenceSnapshot,
  getRunContextEvidenceSnapshot: mocks.getRunContextEvidenceSnapshot,
}));

vi.mock('../runContextStableHash.js', () => ({
  loadStableContextSourceState: mocks.loadStableContextSourceState,
  stableContextHash: mocks.stableContextHash,
}));

vi.mock('../events.js', () => ({
  appendEvent: mocks.appendEvent,
}));

vi.mock('../contextScoring.js', () => ({
  selectContextEvidence: mocks.selectContextEvidence,
}));

vi.mock('./contextOrchestrator.js', () => ({
  contextSourcesForWorkflow: mocks.contextSourcesForWorkflow,
  documentationFromEvidence: mocks.documentationFromEvidence,
  gatherContextEvidence: mocks.gatherContextEvidence,
}));

vi.mock('./workflowActionEngine.js', () => ({
  contextPrepareSources: mocks.contextPrepareSources,
  decisionCheckAreas: mocks.decisionCheckAreas,
  executeRunFinishedActions: vi.fn(),
  recordWorkItemActions: mocks.recordWorkItemActions,
  workflowActionContextForTask: mocks.workflowActionContextForTask,
}));

vi.mock('./commentMirroring.js', () => ({
  enqueueCommentMirrorJobsForComment: vi.fn(),
}));

vi.mock('./publicationOutbox.js', () => ({
  enqueueArtifactPublishJobs: vi.fn(),
}));

vi.mock('./pullRequestOutbox.js', () => ({
  enqueuePrOpenJobs: vi.fn(),
}));

vi.mock('../db.js', () => ({
  withTransaction: vi.fn(),
}));

vi.mock('./repairPolicy.js', () => ({
  decideRepair: vi.fn(),
}));

import { getRunWorkItem } from './runUseCases.js';

describe('getRunWorkItem resume context reuse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getRun.mockResolvedValue(run());
    mocks.getProjectTask.mockResolvedValue(task());
    mocks.getContext.mockResolvedValue([contextDoc()]);
    mocks.listComments.mockResolvedValue([{
      id: 'comment-1',
      taskId: 'task-1',
      author: 'alice',
      body: 'New answer',
      externalId: 'jira-comment-1',
      createdAt: new Date('2026-06-29T10:00:00Z'),
    }]);
    mocks.listRuns.mockResolvedValue([run(), previousRun()]);
    mocks.workflowActionContextForTask.mockResolvedValue({ onEnterActions: [] });
    mocks.contextPrepareSources.mockReturnValue(['project.docs']);
    mocks.decisionCheckAreas.mockReturnValue(['billing']);
    mocks.contextSourcesForWorkflow.mockReturnValue(['project.decisions']);
    mocks.loadStableContextSourceState.mockResolvedValue({ documentation: [], decisions: [], documentationSync: [] });
    mocks.stableContextHash.mockReturnValue('stable-hash-current');
    mocks.createRunContextEvidenceSnapshot.mockResolvedValue({});
    mocks.documentationFromEvidence.mockReturnValue([documentation()]);
    mocks.gatherContextEvidence.mockResolvedValue([gatheredEvidence()]);
    mocks.selectContextEvidence.mockReturnValue({
      evidence: [gatheredEvidence()],
      discarded: [],
      budgetTokens: 4000,
      estimatedTokens: 100,
      charsPerToken: 4,
    });
  });

  it('reuses previous resume evidence when the stable context hash matches and keeps new comments', async () => {
    mocks.getRunContextEvidenceSnapshot.mockImplementation(async (_db: unknown, runId: string) =>
      runId === 'run-current'
        ? null
        : snapshot({ metadata: { stableContextHash: 'stable-hash-current' } })
    );

    const workItem = await getRunWorkItem({} as never, input());

    expect(mocks.gatherContextEvidence).not.toHaveBeenCalled();
    expect(mocks.selectContextEvidence).not.toHaveBeenCalled();
    expect(mocks.appendEvent).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      type: 'context.resume_cache_invalidated',
    }));
    expect(mocks.createRunContextEvidenceSnapshot).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      runId: 'run-current',
      sourceKeys: ['project.decisions', 'project.docs'],
      evidence: [previousEvidence()],
      documentation: [documentation()],
      metadata: expect.objectContaining({
        stableContextHash: 'stable-hash-current',
        reusedFromRunId: 'run-prev',
      }),
    }));
    expect(workItem.contextEvidence).toEqual([previousEvidence()]);
    expect(workItem.comments.map(comment => comment.body)).toEqual(['New answer']);
  });

  it('invalidates resume cache and gathers fresh evidence when the previous stable hash differs', async () => {
    mocks.getRunContextEvidenceSnapshot.mockImplementation(async (_db: unknown, runId: string) =>
      runId === 'run-current'
        ? null
        : snapshot({ metadata: { stableContextHash: 'stable-hash-old' } })
    );

    const workItem = await getRunWorkItem({} as never, input());

    expect(mocks.appendEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      type: 'context.resume_cache_invalidated',
      runId: 'run-current',
      payload: {
        resumeFrom: 'run-prev',
        reason: 'stable_context_changed',
        stableContextHash: 'stable-hash-current',
        previousStableContextHash: 'stable-hash-old',
      },
    }));
    expect(mocks.gatherContextEvidence).toHaveBeenCalledOnce();
    expect(mocks.selectContextEvidence).toHaveBeenCalledOnce();
    expect(mocks.createRunContextEvidenceSnapshot).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      runId: 'run-current',
      evidence: [gatheredEvidence()],
      metadata: expect.objectContaining({
        stableContextHash: 'stable-hash-current',
      }),
    }));
    expect(workItem.contextEvidence).toEqual([gatheredEvidence()]);
  });
});

function input() {
  return {
    runId: 'run-current',
    taskKey: '1',
    projectId: 'project-1',
    actor: 'runner-1',
    contextAdapters: [],
  };
}

function run(): Run {
  return {
    id: 'run-current',
    taskId: 'task-1',
    workflow: 'clarify',
    dedupKey: null,
    status: 'running',
    worker: 'runner-1',
    workflowConfig: { resume_from: 'run-prev' },
    agentProfileId: 'profile-1',
    agentProfileSnapshot: { key: 'business-clarifier' },
    output: {},
    error: null,
    startedAt: null,
    finishedAt: null,
    createdAt: new Date('2026-06-29T10:00:00Z'),
  };
}

function previousRun(): Run {
  return {
    ...run(),
    id: 'run-prev',
    status: 'waiting_on_human',
    createdAt: new Date('2026-06-29T09:00:00Z'),
  };
}

function task(): Task {
  return {
    id: 'task-1',
    projectId: 'project-1',
    key: '1',
    title: 'Clarify task',
    description: 'Needs business details',
    state: 'clarify-business',
    metadata: {},
    externalProvider: null,
    externalId: null,
    externalDeletedAt: null,
    claimedBy: null,
    leaseExpiresAt: null,
    createdAt: new Date('2026-06-29T08:00:00Z'),
    updatedAt: new Date('2026-06-29T08:00:00Z'),
  };
}

function contextDoc() {
  return {
    name: 'requirements.md',
    version: 1,
    content: 'Stable context',
    createdBy: 'alice',
    createdAt: new Date('2026-06-29T08:00:00Z'),
  };
}

function previousEvidence(): ContextEvidence {
  return {
    sourceKey: 'project.docs',
    provider: 'agentboard-context',
    kind: 'documentation',
    title: 'Previous evidence',
    content: 'Reused evidence',
  };
}

function gatheredEvidence(): ContextEvidence {
  return {
    sourceKey: 'project.docs',
    provider: 'agentboard-context',
    kind: 'documentation',
    title: 'Fresh evidence',
    content: 'Fresh evidence content',
  };
}

function documentation() {
  return {
    id: 'doc-1',
    title: 'Doc',
    url: 'https://example.test/doc',
    spaceKey: 'ENG',
    score: 1,
    content: 'Doc content',
  };
}

function snapshot(overrides: { metadata?: Record<string, unknown> } = {}) {
  return {
    id: 'snapshot-prev',
    projectId: 'project-1',
    runId: 'run-prev',
    taskId: 'task-1',
    sourceKeys: ['project.docs'],
    evidence: [previousEvidence()],
    documentation: [documentation()],
    metadata: overrides.metadata ?? {},
    createdAt: new Date('2026-06-29T09:00:00Z'),
  };
}
