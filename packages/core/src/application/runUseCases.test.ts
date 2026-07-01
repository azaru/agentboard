import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextEvidence, Run, Task } from '../types.js';

const mocks = vi.hoisted(() => ({
  getRun: vi.fn(),
  listRuns: vi.fn(),
  getProjectTask: vi.fn(),
  moveProjectTask: vi.fn(),
  getContext: vi.fn(),
  listComments: vi.fn(),
  finishRun: vi.fn(),
  addComment: vi.fn(),
  attachContext: vi.fn(),
  getRunContextEvidenceSnapshot: vi.fn(),
  createRunContextEvidenceSnapshot: vi.fn(),
  recordRunRenderedContext: vi.fn(),
  loadStableContextSourceState: vi.fn(),
  stableContextHash: vi.fn(),
  contextSourcesForWorkflow: vi.fn(),
  gatherContextEvidence: vi.fn(),
  documentationFromEvidence: vi.fn(),
  selectContextEvidence: vi.fn(),
  appendEvent: vi.fn(),
  withTransaction: vi.fn(),
  workflowActionContextForTask: vi.fn(),
  executeRunFinishedActions: vi.fn(),
  contextPrepareSources: vi.fn(),
  decisionCheckAreas: vi.fn(),
  recordWorkItemActions: vi.fn(),
  enqueueCommentMirrorJobsForComment: vi.fn(),
  enqueuePrOpenJobs: vi.fn(),
  decideRepair: vi.fn(),
}));

vi.mock('../runs.js', () => ({
  createPendingRun: vi.fn(),
  finishRun: mocks.finishRun,
  getRun: mocks.getRun,
  listRuns: mocks.listRuns,
  startRun: vi.fn(),
}));

vi.mock('./taskUseCases.js', () => ({
  getProjectTask: mocks.getProjectTask,
  moveProjectTask: mocks.moveProjectTask,
}));

vi.mock('../context.js', () => ({
  attachContext: mocks.attachContext,
  getContext: mocks.getContext,
}));

vi.mock('../comments.js', () => ({
  addComment: mocks.addComment,
  listComments: mocks.listComments,
}));

vi.mock('../runContextEvidenceSnapshots.js', () => ({
  createRunContextEvidenceSnapshot: mocks.createRunContextEvidenceSnapshot,
  getRunContextEvidenceSnapshot: mocks.getRunContextEvidenceSnapshot,
  recordRunRenderedContext: mocks.recordRunRenderedContext,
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
  executeRunFinishedActions: mocks.executeRunFinishedActions,
  recordWorkItemActions: mocks.recordWorkItemActions,
  workflowActionContextForTask: mocks.workflowActionContextForTask,
}));

vi.mock('./commentMirroring.js', () => ({
  enqueueCommentMirrorJobsForComment: mocks.enqueueCommentMirrorJobsForComment,
}));

vi.mock('./pullRequestOutbox.js', () => ({
  enqueuePrOpenJobs: mocks.enqueuePrOpenJobs,
}));

vi.mock('../db.js', () => ({
  withTransaction: mocks.withTransaction,
}));

vi.mock('./repairPolicy.js', () => ({
  decideRepair: mocks.decideRepair,
}));

import {
  buildBusinessClarifySuccessComment,
  buildTechnicalClarifySuccessComment,
  finishRunWorkItem,
  getRunWorkItem,
} from './runUseCases.js';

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

describe('finishRunWorkItem clarification events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getProjectTask.mockResolvedValue(task());
    mocks.workflowActionContextForTask.mockResolvedValue({
      workflowConfig: { states: { 'clarify-business': {} } },
      onRunFinishedActions: [],
    });
    mocks.withTransaction.mockImplementation(async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => fn({ tx: true }));
    mocks.getRun.mockResolvedValue({
      ...run(),
      id: 'run-waiting',
      status: 'running',
      workflowConfig: { audience: 'business' },
    });
    mocks.executeRunFinishedActions.mockResolvedValue(undefined);
    mocks.decideRepair.mockReturnValue({ action: 'none' });
    mocks.addComment.mockResolvedValue({
      id: 'comment-question',
      taskId: 'task-1',
      author: 'runner-1',
      body: 'Which billing region should we use?',
      externalId: null,
      createdAt: new Date('2026-06-29T10:00:00Z'),
    });
    mocks.finishRun.mockResolvedValue({
      ...run(),
      id: 'run-waiting',
      status: 'waiting_on_human',
      finishedAt: new Date('2026-06-29T10:00:00Z'),
    });
    mocks.enqueueCommentMirrorJobsForComment.mockResolvedValue([]);
    mocks.enqueuePrOpenJobs.mockResolvedValue([]);
    mocks.moveProjectTask.mockResolvedValue({ ...task(), state: 'clarify-technical' });
  });

  it('emits clarification.question_opened when a work item waits on a human', async () => {
    await finishRunWorkItem({} as never, {
      runId: 'run-waiting',
      taskKey: '1',
      projectId: 'project-1',
      worker: 'runner-1',
      status: 'waiting_on_human',
      error: 'Needs billing context',
      artifacts: [],
      comments: [{ body: 'Which billing region should we use?' }],
      commentPlanners: [],
    });

    expect(mocks.appendEvent).toHaveBeenCalledWith(expect.anything(), {
      type: 'clarification.question_opened',
      projectId: 'project-1',
      taskId: 'task-1',
      runId: 'run-waiting',
      actor: 'runner-1',
      payload: {
        runId: 'run-waiting',
        workflow: 'clarify',
        agentProfileKey: 'business-clarifier',
        question: 'Which billing region should we use?',
        reason: 'Needs billing context',
        audience: 'business',
        requiredRole: null,
        askedCommentId: 'comment-question',
        threadId: 'task-1:clarify',
      },
    });
  });

  it('auto-advances a succeeded run to exit.to when no exit requirement is configured', async () => {
    mocks.workflowActionContextForTask.mockResolvedValueOnce({
      workflowConfig: { states: { 'clarify-business': { exit: { to: 'clarify-technical' } } } },
      onRunFinishedActions: [],
    });
    mocks.addComment.mockResolvedValue(null);
    mocks.finishRun.mockResolvedValue({
      ...run(),
      id: 'run-current',
      status: 'succeeded',
      finishedAt: new Date('2026-06-29T10:00:00Z'),
    });

    const result = await finishRunWorkItem({} as never, {
      runId: 'run-current',
      taskKey: '1',
      projectId: 'project-1',
      worker: 'runner-1',
      status: 'succeeded',
      artifacts: [{ name: 'refined-spec.md', content: '# Spec' }],
      comments: [],
      commentPlanners: [],
    });

    expect(mocks.moveProjectTask).toHaveBeenCalledWith(expect.anything(), 'project-1', '1', 'clarify-technical', {
      name: 'system',
      role: 'system',
    });
    expect(result.task.state).toBe('clarify-technical');
  });

  it('does not implicitly publish artifacts for clarify runs', async () => {
    mocks.addComment.mockResolvedValue(null);
    mocks.finishRun.mockResolvedValue({
      ...run(),
      id: 'run-current',
      status: 'succeeded',
      finishedAt: new Date('2026-06-29T10:00:00Z'),
    });

    await finishRunWorkItem({} as never, {
      runId: 'run-current',
      taskKey: '1',
      projectId: 'project-1',
      worker: 'runner-1',
      status: 'succeeded',
      artifacts: [{ name: 'tech-spec.md', content: '# Tech Spec' }],
      comments: [],
      commentPlanners: [],
    });

    expect(mocks.executeRunFinishedActions).toHaveBeenCalledOnce();
  });

  it('does not implicitly publish artifacts for failed runs', async () => {
    mocks.getRun.mockResolvedValueOnce({
      ...run(),
      id: 'run-current',
      workflow: 'implement',
      status: 'running',
    });
    mocks.finishRun.mockResolvedValue({
      ...run(),
      id: 'run-current',
      workflow: 'implement',
      status: 'failed',
      finishedAt: new Date('2026-06-29T10:00:00Z'),
    });

    await finishRunWorkItem({} as never, {
      runId: 'run-current',
      taskKey: '1',
      projectId: 'project-1',
      worker: 'runner-1',
      status: 'failed',
      error: 'verification failed',
      artifacts: [{ name: 'debug.md', content: '# Debug' }],
      comments: [],
      commentPlanners: [],
    });

    expect(mocks.executeRunFinishedActions).toHaveBeenCalledOnce();
  });

  it('does not implicitly publish artifacts for succeeded non-clarify runs', async () => {
    mocks.getRun.mockResolvedValueOnce({
      ...run(),
      id: 'run-current',
      workflow: 'implement',
      status: 'running',
    });
    mocks.finishRun.mockResolvedValue({
      ...run(),
      id: 'run-current',
      workflow: 'implement',
      status: 'succeeded',
      finishedAt: new Date('2026-06-29T10:00:00Z'),
    });

    await finishRunWorkItem({} as never, {
      runId: 'run-current',
      taskKey: '1',
      projectId: 'project-1',
      worker: 'runner-1',
      status: 'succeeded',
      artifacts: [{ name: 'implementation-notes.md', content: '# Notes' }],
      comments: [],
      commentPlanners: [],
    });

    expect(mocks.enqueueCommentMirrorJobsForComment).not.toHaveBeenCalled();
  });

  it('adds a mirrored summary comment when clarify succeeds without questions', async () => {
    mocks.addComment.mockResolvedValue({
      id: 'comment-summary',
      taskId: 'task-1',
      author: 'runner-1',
      body: 'Clarify completed with no blocking business questions.',
      externalId: null,
      createdAt: new Date('2026-06-29T10:00:00Z'),
    });
    mocks.enqueueCommentMirrorJobsForComment.mockResolvedValue([{ id: 'mirror-1', provider: 'jira' }]);
    mocks.finishRun.mockResolvedValue({
      ...run(),
      id: 'run-current',
      status: 'succeeded',
      finishedAt: new Date('2026-06-29T10:00:00Z'),
    });

    await finishRunWorkItem({} as never, {
      runId: 'run-current',
      taskKey: '1',
      projectId: 'project-1',
      worker: 'runner-1',
      status: 'succeeded',
      artifacts: [{
        name: 'refined-spec.md',
        content: [
          '# Refined Spec',
          '',
          '## Business Objective',
          'Onboard a local worker without a manual setup handoff.',
          '',
          '## Business Plan',
          '- Reuse the existing Jira intake flow.',
          '- Auto-create the worker setup task after triage.',
          '',
          '## Acceptance Criteria',
          '- Product can move directly from intake to technical clarify.',
          '- No manual handoff note is required.',
          '',
          '## Expected Behavior',
          '- Jira contains the clarified user-visible outcome before technical clarification starts.',
          '- The next clarify step can derive implementation checks from the behavior description.',
          '',
          '## User Stories',
          '- As a product manager, I can read the clarified issue and confirm the intended outcome.',
          '- As an engineer, I can see the user value before planning implementation.',
        ].join('\n'),
      }],
      comments: [],
      commentPlanners: [{ provider: 'jira', canMirror: () => true }],
    });

    expect(mocks.addComment).toHaveBeenCalledWith(expect.anything(), { projectId: 'project-1', taskKey: '1' }, {
      author: 'runner-1',
      body: expect.stringContaining('Clarify completed with no blocking business questions.'),
    });
    expect(mocks.addComment.mock.calls[0]?.[2].body).toContain('Business plan: Reuse the existing Jira intake flow. Auto-create the worker setup task after triage.');
    expect(mocks.addComment.mock.calls[0]?.[2].body).toContain('Acceptance: Product can move directly from intake to technical clarify. No manual handoff note is required.');
    expect(mocks.addComment.mock.calls[0]?.[2].body).toContain('Expected behavior: Jira contains the clarified user-visible outcome before technical clarification starts.');
    expect(mocks.addComment.mock.calls[0]?.[2].body).toContain('User stories: As a product manager, I can read the clarified issue and confirm the intended outcome.');
    expect(mocks.addComment.mock.calls[0]?.[2].body).toContain('Artifacts: refined-spec.md');
    expect(mocks.addComment.mock.calls[0]?.[2].body).toContain('Next step: Technical clarification can continue using the attached refined spec.');
    expect(mocks.addComment.mock.calls[0]?.[2].body).not.toContain('Full artifacts are attached to the task.');
    expect(mocks.enqueueCommentMirrorJobsForComment).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      task: expect.objectContaining({ id: 'task-1' }),
      author: 'runner-1',
      body: expect.stringContaining('Artifacts: refined-spec.md'),
    }));
    expect(mocks.enqueueCommentMirrorJobsForComment).toHaveBeenCalledOnce();
  });

  it('does not auto-advance when the state requires human approval', async () => {
    mocks.workflowActionContextForTask.mockResolvedValueOnce({
      workflowConfig: { states: { 'clarify-business': { exit: { requires: 'human_approve', to: 'clarify-technical' } } } },
      onRunFinishedActions: [],
    });
    mocks.addComment.mockResolvedValue(null);
    mocks.finishRun.mockResolvedValue({
      ...run(),
      id: 'run-current',
      status: 'succeeded',
      finishedAt: new Date('2026-06-29T10:00:00Z'),
    });

    const result = await finishRunWorkItem({} as never, {
      runId: 'run-current',
      taskKey: '1',
      projectId: 'project-1',
      worker: 'runner-1',
      status: 'succeeded',
      artifacts: [{ name: 'refined-spec.md', content: '# Spec' }],
      comments: [],
      commentPlanners: [],
    });

    expect(mocks.moveProjectTask).not.toHaveBeenCalled();
    expect(result.task.state).toBe('clarify-business');
  });
});

describe('clarify success comment helpers', () => {
  it('builds a concise business clarify success comment from refined-spec sections', () => {
    const comment = buildBusinessClarifySuccessComment([
      '# Refined Spec',
      '',
      '## Business Objective',
      'Onboard a local worker without a manual setup handoff.',
      '',
      '## Business Plan',
      '- Keep Jira as the source of truth.',
      '- Auto-create the worker setup checklist after intake.',
      '',
      '## Acceptance Criteria',
      '- PM can confirm the plan from Jira comments alone.',
      '- Technical clarify has enough detail to continue without another product loop.',
      '',
      '## Expected Behavior',
      '- Jira receives a clear business summary with the expected user-visible behavior.',
      '- Technical clarify can translate that behavior into implementation checks.',
      '',
      '## User Stories',
      '- As a PM, I can confirm whether the clarified issue matches the intended outcome.',
      '- As an engineer, I can understand the user value before implementation planning.',
      '',
      '## Open Questions',
      'None.',
    ].join('\n'));

    expect(comment).toContain('Clarify completed with no blocking business questions.');
    expect(comment).toContain('Business plan: Keep Jira as the source of truth. Auto-create the worker setup checklist after intake.');
    expect(comment).toContain('Acceptance: PM can confirm the plan from Jira comments alone. Technical clarify has enough detail to continue without another product loop.');
    expect(comment).toContain('Expected behavior: Jira receives a clear business summary with the expected user-visible behavior.');
    expect(comment).toContain('User stories: As a PM, I can confirm whether the clarified issue matches the intended outcome.');
    expect(comment).toContain('Artifacts: refined-spec.md');
    expect(comment).toContain('Next step: Technical clarification can continue using the attached refined spec.');
    expect(comment).not.toContain('Full artifacts are attached to the task.');
    expect(comment).not.toContain('Open Questions');
  });

  it('builds a concise technical clarify success comment from tech-spec sections', () => {
    const comment = buildTechnicalClarifySuccessComment([
      '# Tech Spec',
      '',
      '## Implementation Plan',
      'Update the clarify success formatter in runUseCases and cover it with unit tests.',
      '',
      '## Components/Paths',
      '- packages/core/src/application/runUseCases.ts',
      '- packages/core/src/application/runUseCases.test.ts',
      '',
      '## Verification',
      '- Run the targeted vitest suite for runUseCases.',
      '- Confirm comment mirror jobs still enqueue.',
      '',
      '## Risks',
      'Low risk because the change is isolated to comment formatting.',
    ].join('\n'));

    expect(comment).toContain('Clarify technical completed. No blocking questions.');
    expect(comment).toContain('Implementation plan: Update the clarify success formatter in runUseCases and cover it with unit tests.');
    expect(comment).toContain('Components: packages/core/src/application/runUseCases.ts packages/core/src/application/runUseCases.test.ts');
    expect(comment).toContain('Verification: Run the targeted vitest suite for runUseCases. Confirm comment mirror jobs still enqueue.');
    expect(comment).toContain('Artifacts: tech-spec.md, acceptance.json');
    expect(comment).toContain('Next: Ready for implementation; claim the task from Ready to Develop.');
    expect(comment).toContain('Ready for implementation');
    expect(comment).not.toContain('implementation planning');
    expect(comment).not.toContain('Full artifacts are attached to the task.');
    expect(comment).not.toContain('##');
  });
});

function input() {
  return {
    runId: 'run-current',
    taskKey: '1',
    projectId: 'project-1',
    actor: 'runner-1',
    contextProviders: [],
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
