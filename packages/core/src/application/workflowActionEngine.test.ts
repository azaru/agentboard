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

describe('executeRunFinishedActions artifact.validate clarify contracts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.recordWorkflowActionRun.mockResolvedValue({});
    mocks.appendEvent.mockResolvedValue({});
  });

  it('accepts refined-spec.md when required business sections are concrete', async () => {
    await expect(executeRunFinishedActions({} as never, {
      projectId: 'project-1',
      task: { ...task(), state: 'clarify-business' },
      run: { ...run(), agentProfileSnapshot: { key: 'business-clarifier' } },
      actor: 'runner-1',
      status: 'succeeded',
      artifacts: [
        { name: 'refined-spec.md', content: refinedSpec() },
      ],
      comments: [],
      actions: [{
        type: 'artifact.validate',
        required: ['refined-spec.md'],
      }],
      artifactAdapters: [],
    })).resolves.toMatchObject({ verifyGateFailed: false });

    expect(mocks.recordWorkflowActionRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      actionType: 'artifact.validate',
      status: 'succeeded',
      output: { checked: ['refined-spec.md'] },
    }));
  });

  it('rejects refined-spec.md when a required section is missing or generic', async () => {
    await expect(executeRunFinishedActions({} as never, {
      projectId: 'project-1',
      task: { ...task(), state: 'clarify-business' },
      run: { ...run(), agentProfileSnapshot: { key: 'business-clarifier' } },
      actor: 'runner-1',
      status: 'succeeded',
      artifacts: [
        {
          name: 'refined-spec.md',
          content: [
            '# Refined Spec',
            '',
            '## Business Objective',
            'TBD.',
            '',
            '## Users/Stakeholders',
            'PM and engineering.',
          ].join('\n'),
        },
      ],
      comments: [],
      actions: [{
        type: 'artifact.validate',
        required: ['refined-spec.md'],
      }],
      artifactAdapters: [],
    })).rejects.toBeInstanceOf(ValidationError);

    expect(mocks.recordWorkflowActionRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      actionType: 'artifact.validate',
      status: 'failed',
      output: expect.objectContaining({
        artifact: 'refined-spec.md',
        fieldPath: 'refined-spec.md#business-objective',
      }),
    }));
  });

  it('rejects refined-spec.md when user stories are missing', async () => {
    await expect(executeRunFinishedActions({} as never, {
      projectId: 'project-1',
      task: { ...task(), state: 'clarify-business' },
      run: { ...run(), agentProfileSnapshot: { key: 'business-clarifier' } },
      actor: 'runner-1',
      status: 'succeeded',
      artifacts: [
        {
          name: 'refined-spec.md',
          content: refinedSpec()
            .replace([
              '## User Stories',
              '- As a product manager, I want the clarify output to state the user-facing outcome so I can validate the ticket before engineering work starts.',
              '- As an engineer, I want the clarified issue to include user stories so technical clarify can preserve the intended user value.',
              '',
            ].join('\n'), '')
        },
      ],
      comments: [],
      actions: [{
        type: 'artifact.validate',
        required: ['refined-spec.md'],
      }],
      artifactAdapters: [],
    })).rejects.toBeInstanceOf(ValidationError);

    expect(mocks.recordWorkflowActionRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      actionType: 'artifact.validate',
      status: 'failed',
      output: expect.objectContaining({
        artifact: 'refined-spec.md',
        fieldPath: 'refined-spec.md#user-stories',
      }),
    }));
  });

  it('rejects refined-spec.md when expected behavior is missing', async () => {
    await expect(executeRunFinishedActions({} as never, {
      projectId: 'project-1',
      task: { ...task(), state: 'clarify-business' },
      run: { ...run(), agentProfileSnapshot: { key: 'business-clarifier' } },
      actor: 'runner-1',
      status: 'succeeded',
      artifacts: [
        {
          name: 'refined-spec.md',
          content: refinedSpec().replace([
            '## Expected Behavior',
            '- A clarified issue includes the expected user-visible behavior, including the successful path and any meaningful error or empty states.',
            '- Technical clarify can rely on that behavior description when deriving acceptance checks and implementation scope.',
            '',
          ].join('\n'), ''),
        },
      ],
      comments: [],
      actions: [{
        type: 'artifact.validate',
        required: ['refined-spec.md'],
      }],
      artifactAdapters: [],
    })).rejects.toBeInstanceOf(ValidationError);

    expect(mocks.recordWorkflowActionRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      actionType: 'artifact.validate',
      status: 'failed',
      output: expect.objectContaining({
        artifact: 'refined-spec.md',
        fieldPath: 'refined-spec.md#expected-behavior',
      }),
    }));
  });

  it('accepts technical-scope.json when it matches acceptance ids', async () => {
    await expect(executeRunFinishedActions({} as never, {
      projectId: 'project-1',
      task: task(),
      run: run(),
      actor: 'runner-1',
      status: 'succeeded',
      artifacts: [
        { name: 'tech-spec.md', content: techSpec() },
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

  it('accepts tech-spec.md data api or workflow heading aliases', async () => {
    await expect(executeRunFinishedActions({} as never, {
      projectId: 'project-1',
      task: task(),
      run: run(),
      actor: 'runner-1',
      status: 'succeeded',
      artifacts: [
        {
          name: 'tech-spec.md',
          content: techSpec()
            .replace(
              [
                '## Data/API/Workflow Changes',
                '- No public API changes.',
                '- Clarify run validation becomes stricter for attached markdown artifacts.',
              ].join('\n'),
              [
                '## Data API Or Workflow Changes',
                '',
                '### API',
                '- No public API changes.',
                '',
                '### Workflow',
                '- Clarify run validation becomes stricter for attached markdown artifacts.',
              ].join('\n'),
            ),
        },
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
  });

  it('rejects tech-spec.md when required plan sections are missing or generic', async () => {
    await expect(executeRunFinishedActions({} as never, {
      projectId: 'project-1',
      task: task(),
      run: run(),
      actor: 'runner-1',
      status: 'succeeded',
      artifacts: [
        {
          name: 'tech-spec.md',
          content: [
            '# Tech Spec',
            '',
            '## Implementation Plan',
            'TBD.',
            '',
            '## Components/Paths',
            '- packages/api/**',
          ].join('\n'),
        },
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
    })).rejects.toBeInstanceOf(ValidationError);

    expect(mocks.recordWorkflowActionRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      actionType: 'artifact.validate',
      status: 'failed',
      output: expect.objectContaining({
        artifact: 'tech-spec.md',
        fieldPath: 'tech-spec.md#implementation-plan',
      }),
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
        { name: 'tech-spec.md', content: techSpec() },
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

  it('rejects clarify waiting_on_human without the question audit artifact', async () => {
    await expect(executeRunFinishedActions({} as never, {
      projectId: 'project-1',
      task: { ...task(), state: 'clarify-business' },
      run: { ...run(), agentProfileSnapshot: { key: 'business-clarifier' } },
      actor: 'runner-1',
      status: 'waiting_on_human',
      artifacts: [],
      comments: [{
        body: 'Which billing region should we use? Recommended answer: default to EU until legal confirms otherwise.',
      }],
      actions: [{
        type: 'artifact.validate',
        required: ['refined-spec.md'],
      }],
      artifactAdapters: [],
    })).rejects.toBeInstanceOf(ValidationError);

    expect(mocks.recordWorkflowActionRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      actionType: 'artifact.validate',
      status: 'failed',
      output: expect.objectContaining({
        artifact: 'clarification-question-analysis.md',
        fieldPath: 'clarification-question-analysis.md',
      }),
    }));
  });

  it('accepts clarify waiting_on_human question analysis with generated-question headings', async () => {
    await expect(executeRunFinishedActions({} as never, {
      projectId: 'project-1',
      task: { ...task(), state: 'clarify-business' },
      run: { ...run(), agentProfileSnapshot: { key: 'business-clarifier' } },
      actor: 'runner-1',
      status: 'waiting_on_human',
      artifacts: [{
        name: 'clarification-question-analysis.md',
        content: questionAnalysis(),
      }],
      comments: [{
        body: [
          'Which worker onboarding should this item cover first: customer/BYO runner, production outbox worker, or queue worker?',
          '',
          'Recommended answer: cover the customer/BYO agent runner setup path first.',
          '',
          'Why this is not inferable: the task title is ambiguous and available evidence uses worker for multiple surfaces.',
          '',
          'Why it blocks progress: the target worker determines users, scope, acceptance criteria, and technical clarify path.',
        ].join('\n'),
      }],
      actions: [{
        type: 'artifact.validate',
        required: ['refined-spec.md'],
      }],
      artifactAdapters: [],
    })).resolves.toMatchObject({ verifyGateFailed: false });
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

function refinedSpec(): string {
  return [
    '# Refined Spec',
    '',
    '## Business Objective',
    'Let product and engineering agree on a worker bootstrap path without extra manual handoff.',
    '',
    '## Users/Stakeholders',
    '- Product managers who triage incoming Jira tickets.',
    '- Engineers who need an implementation-ready technical clarify handoff.',
    '',
    '## User Stories',
    '- As a product manager, I want the clarify output to state the user-facing outcome so I can validate the ticket before engineering work starts.',
    '- As an engineer, I want the clarified issue to include user stories so technical clarify can preserve the intended user value.',
    '',
    '## In Scope',
    '- Clarify the bootstrap flow for local workers.',
    '- Keep the Jira comment loop useful for product.',
    '',
    '## Expected Behavior',
    '- A clarified issue includes the expected user-visible behavior, including the successful path and any meaningful error or empty states.',
    '- Technical clarify can rely on that behavior description when deriving acceptance checks and implementation scope.',
    '',
    '## Non-Goals',
    '- Replacing Jira.',
    '- Designing the final technical implementation.',
    '',
    '## Acceptance Criteria',
    '- Product can approve the business direction from the clarify output alone.',
    '- Technical clarify can continue without another business clarification loop.',
    '',
    '## Business Plan',
    '- Keep Jira as the intake and comment surface.',
    '- Auto-create the follow-up worker setup path once the ticket is triaged.',
    '',
    '## Inferred Answers/Evidence',
    '- Existing workflow docs show Jira remains the source of truth.',
    '- Previous runs indicate manual handoffs create delay.',
    '',
    '## Assumptions',
    '- The local worker remains the supported bootstrap path.',
    '',
    '## Rejected Interpretations',
    '- Do not treat this as a request to redesign AgentBoard onboarding.',
    '',
    '## Residual Risks/Questions',
    '- Legal review for billing region may still be needed after business clarify.',
  ].join('\n');
}

function techSpec(): string {
  return [
    '# Tech Spec',
    '',
    '## Implementation Plan',
    '- Update the clarify success formatter to summarize the actual plan.',
    '- Add deterministic clarify artifact validation for business and technical outputs.',
    '',
    '## Components/Paths',
    '- packages/core/src/application/runUseCases.ts for clarify success comments.',
    '- packages/core/src/application/workflowActionEngine.ts for deterministic clarify validation.',
    '',
    '## Data/API/Workflow Changes',
    '- No public API changes.',
    '- Clarify run validation becomes stricter for attached markdown artifacts.',
    '',
    '## Edge Cases',
    '- Reject minimal placeholder sections such as TBD or N/A.',
    '- Reject waiting_on_human runs that ask a question without the audit artifact.',
    '',
    '## Verification Plan',
    '- Run the focused vitest suites for runUseCases and workflowActionEngine.',
    '',
    '## Risks',
    '- Existing weak clarify artifacts will now fail validation until updated.',
    '',
    '## Inferred Answers/Evidence',
    '- Current tests show comment summaries only extract generic outcome/evidence blocks.',
    '- The workflow already distinguishes business and technical clarify states.',
    '',
    '## Assumptions',
    '- The clarify workflow remains the only producer of these artifacts.',
    '',
    '## Rejected Interpretations',
    '- Do not add LLM-based validation for clarify artifacts.',
  ].join('\n');
}

function questionAnalysis(): string {
  return [
    '# Clarification Question Analysis',
    '',
    '## Reviewed Sources',
    '- Task title and description from the work item.',
    '- Project documentation and repository context evidence.',
    '',
    '## Known Facts',
    '- The title mentions worker onboarding but does not identify the worker type.',
    '- The repository uses worker for multiple active product and operational surfaces.',
    '',
    '## Inferred Answers',
    '- The most likely target is the customer/BYO agent runner setup path.',
    '- Production outbox worker and queue worker onboarding are also plausible.',
    '',
    '## Rejected Interpretations',
    '- Do not treat this as implementation work yet because this is business clarify.',
    '- Do not assume the outbox worker because the task does not mention production effects.',
    '',
    '## Generated Question',
    'Which worker onboarding should this item cover first: customer/BYO runner, production outbox worker, or queue worker?',
    '',
    '## Why The Question Is Not Inferable',
    'The task title is ambiguous and available evidence uses worker for multiple active surfaces.',
    '',
    '## Why The Question Blocks Progress',
    'The target worker determines users, scope, acceptance criteria, and technical clarify path.',
    '',
    '## Recommended Answer',
    'Cover the customer/BYO agent runner setup path first because it matches the product model.',
  ].join('\n');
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
    agentProfileSnapshot: { key: 'technical-clarifier' },
    output: {},
    error: null,
    startedAt: null,
    finishedAt: null,
    createdAt: new Date('2026-06-29T10:00:00Z'),
  };
}
