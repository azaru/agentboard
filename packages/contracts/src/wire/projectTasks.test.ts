import { describe, expect, it } from 'vitest';
import {
  ClaimNextTaskInputSchema,
  ClarificationThreadAnswerResultSchema,
  ClarificationThreadProjectionSchema,
  CommentSchema,
  ContextDocSchema,
  ProjectTaskCreateInputSchema,
  ProjectTaskDetailSchema,
  TaskClaimInputSchema,
  TaskChecklistItemInputSchema,
  TaskCompleteInputSchema,
  TaskMetadataUpdateInputSchema,
  TaskMoveInputSchema,
  TaskReleaseInputSchema,
  TaskRunCreateInputSchema,
  TaskVerificationInputSchema,
  ListTasksFilterSchema,
} from './projectTasks.js';

describe('ProjectTaskCreateInputSchema', () => {
  it('parses canonical camelCase task create input', () => {
    const input = ProjectTaskCreateInputSchema.parse({
      title: 'Implement billing retry',
      description: 'Handle idempotent callbacks',
      state: 'ready-to-develop',
      externalProvider: 'jira',
      externalId: 'ENG-123',
      metadata: {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'agentboard-auto-implement' },
        },
      },
    });

    expect(input.externalProvider).toBe('jira');
    expect(input.externalId).toBe('ENG-123');
    expect(input.metadata?.automation?.autoImplement).toBe(true);
  });

  it('rejects removed routing metadata', () => {
    const parsed = ProjectTaskCreateInputSchema.safeParse({
      title: 'Implement billing retry',
      metadata: { repo: 'api', taskType: 'feature', components: ['backend'] },
    });

    expect(parsed.success).toBe(false);
  });
});

describe('ListTasksFilterSchema', () => {
  it('parses canonical task list query filters', () => {
    const input = ListTasksFilterSchema.parse({
      state: 'ready',
      claimedBy: 'worker-1',
      externalProvider: 'jira',
      includeDeleted: 'true',
    });

    expect(input).toEqual({
      state: 'ready',
      claimedBy: 'worker-1',
      externalProvider: 'jira',
      includeDeleted: true,
    });
  });
});

describe('TaskMetadataUpdateInputSchema', () => {
  it('parses task metadata update bodies', () => {
    const input = TaskMetadataUpdateInputSchema.parse({
      metadata: {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'agentboard-auto-implement' },
        },
      },
    });

    expect(input.metadata?.automation?.source.provider).toBe('jira');
  });
});

describe('TaskMoveInputSchema', () => {
  it('parses task move bodies', () => {
    const input = TaskMoveInputSchema.parse({ to: 'in-review' });

    expect(input.to).toBe('in-review');
  });
});

describe('TaskChecklistItemInputSchema', () => {
  it('trims checklist item bodies and rejects blanks', () => {
    const input = TaskChecklistItemInputSchema.parse({ item: '  acceptance reviewed  ' });
    const parsedBlank = TaskChecklistItemInputSchema.safeParse({ item: '   ' });

    expect(input.item).toBe('acceptance reviewed');
    expect(parsedBlank.success).toBe(false);
  });
});

describe('TaskVerificationInputSchema', () => {
  it('parses attended verification bodies', () => {
    const input = TaskVerificationInputSchema.parse({
      branch: 'agentboard/1-run',
      verification: {
        passed: true,
        checks: [{
          id: 'manual-review',
          name: 'manual review',
          passed: true,
          status: 'skipped',
          type: 'manual',
        }],
      },
    });

    expect(input.branch).toBe('agentboard/1-run');
    expect(input.verification.passed).toBe(true);
  });
});

describe('ClaimNextTaskInputSchema', () => {
  it('parses claim-next input with an automation metadata filter', () => {
    const input = ClaimNextTaskInputSchema.parse({
      state: 'ready-to-develop',
      worker: 'runner-1',
      ttlSeconds: 600,
      source: 'daemon',
      metadataFilter: {
        automation: {
          autoImplement: true,
        },
      },
    });

    expect(input.metadataFilter?.automation.autoImplement).toBe(true);
    expect(input.ttlSeconds).toBe(600);
  });

  it('rejects missing required claim-next fields', () => {
    const parsed = ClaimNextTaskInputSchema.safeParse({
      ttlSeconds: 600,
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues.map(issue => issue.path)).toEqual([['state'], ['worker']]);
    expect(parsed.error.issues[0]?.message).toBe('state and worker are required');
  });

  it('rejects non-positive claim-next TTLs', () => {
    const parsed = ClaimNextTaskInputSchema.safeParse({
      state: 'ready-to-develop',
      worker: 'runner-1',
      ttlSeconds: 0,
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues[0]?.path).toEqual(['ttlSeconds']);
    expect(parsed.error.issues[0]?.message).toBe('ttlSeconds must be positive');
  });
});

describe('TaskClaimInputSchema', () => {
  it('parses canonical camelCase claim input', () => {
    const input = TaskClaimInputSchema.parse({
      worker: 'runner-1',
      ttlSeconds: 600,
      source: 'daemon',
    });

    expect(input.worker).toBe('runner-1');
    expect(input.ttlSeconds).toBe(600);
  });

  it('rejects non-positive claim TTLs', () => {
    const parsed = TaskClaimInputSchema.safeParse({
      worker: 'runner-1',
      ttlSeconds: -1,
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues[0]?.path).toEqual(['ttlSeconds']);
    expect(parsed.error.issues[0]?.message).toBe('ttlSeconds must be positive');
  });
});

describe('TaskReleaseInputSchema', () => {
  it('parses canonical release input', () => {
    const input = TaskReleaseInputSchema.parse({ worker: 'runner-1' });

    expect(input.worker).toBe('runner-1');
  });
});

describe('TaskCompleteInputSchema', () => {
  it('parses task completion output without worker plumbing', () => {
    const input = TaskCompleteInputSchema.parse({ output: { ok: true } });
    const legacy = TaskCompleteInputSchema.safeParse({ worker: 'runner-1', output: { ok: true } });

    expect(input.output).toEqual({ ok: true });
    expect(legacy.success).toBe(false);
  });
});

describe('TaskRunCreateInputSchema', () => {
  it('parses canonical camelCase run creation input', () => {
    const input = TaskRunCreateInputSchema.parse({
      workflow: 'implement',
      workflowConfig: { outputArtifact: 'refined-spec.md' },
      agentProfile: 'business-clarifier',
    });

    expect(input.workflowConfig).toEqual({ outputArtifact: 'refined-spec.md' });
    expect(input.agentProfile).toBe('business-clarifier');
  });
});

describe('ContextDocSchema', () => {
  it('parses the public context document JSON shape', () => {
    const doc = ContextDocSchema.parse({
      name: 'acceptance.json',
      version: 2,
      content: '{"repos":["web"]}',
      createdBy: 'runner-1',
      createdAt: '2026-06-30T10:00:00.000Z',
    });

    expect(doc.version).toBe(2);
    expect(doc.createdBy).toBe('runner-1');
  });

  it('rejects Date objects for public timestamp fields', () => {
    const parsed = ContextDocSchema.safeParse({
      name: 'acceptance.json',
      version: 2,
      content: '{"repos":["web"]}',
      createdBy: 'runner-1',
      createdAt: new Date('2026-06-30T10:00:00.000Z'),
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues.map(issue => issue.path)).toEqual([['createdAt']]);
  });
});

describe('CommentSchema', () => {
  it('parses task comments with nullable external ids', () => {
    const comment = CommentSchema.parse({
      id: 'comment-1',
      taskId: 'task-1',
      author: 'worker-1',
      body: 'Use EMEA.',
      externalId: null,
      createdAt: '2026-06-30T10:05:00.000Z',
    });

    expect(comment.externalId).toBeNull();
  });

  it('rejects comments without required body text', () => {
    const parsed = CommentSchema.safeParse({
      id: 'comment-1',
      taskId: 'task-1',
      author: 'worker-1',
      externalId: null,
      createdAt: '2026-06-30T10:05:00.000Z',
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues.map(issue => issue.path)).toEqual([['body']]);
  });
});

describe('ClarificationThreadProjectionSchema', () => {
  it('parses clarification projections with open and historical threads', () => {
    const projection = ClarificationThreadProjectionSchema.parse({
      taskKey: 'SOFT-1',
      openThread: {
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
        openedAt: '2026-06-29T10:00:00.000Z',
        answeredAt: null,
      },
      threads: [
        {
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
          openedAt: '2026-06-29T10:00:00.000Z',
          answeredAt: null,
        },
      ],
    });

    expect(projection.openThread?.question).toBe('Which billing region?');
    expect(projection.threads).toHaveLength(1);
  });
});

describe('ClarificationThreadAnswerResultSchema', () => {
  it('parses clarification answer results with updated projections', () => {
    const result = ClarificationThreadAnswerResultSchema.parse({
      comment: {
        id: 'comment-answer',
        taskId: 'task-1',
        author: 'worker-1',
        body: 'Use EMEA.',
        externalId: null,
        createdAt: '2026-06-29T10:05:00.000Z',
      },
      projection: {
        taskKey: 'SOFT-1',
        openThread: null,
        threads: [
          {
            threadId: 'task-1:clarify',
            status: 'answered',
            workflow: 'clarify',
            agentProfileKey: 'business-clarifier',
            audience: 'business',
            question: 'Which billing region?',
            askedBy: 'worker-1',
            answeredBy: 'worker-1',
            openedByRunId: 'run-1',
            closedByRunId: 'run-2',
            askedCommentId: 'comment-question',
            answeredCommentId: 'comment-answer',
            openedAt: '2026-06-29T10:00:00.000Z',
            answeredAt: '2026-06-29T10:05:00.000Z',
          },
        ],
      },
    });

    expect(result.comment?.body).toBe('Use EMEA.');
    expect(result.projection.openThread).toBeNull();
  });
});

describe('ProjectTaskDetailSchema', () => {
  it('parses the real project task DTO shape including route detail fields', () => {
    const task = ProjectTaskDetailSchema.parse({
      id: 'task-1',
      projectId: 'project-1',
      key: '1',
      title: 'Implement API',
      description: 'Task-scoped project routes',
      state: 'in-progress',
      metadata: {
        automation: {
          autoImplement: true,
          source: { provider: 'jira', kind: 'label', value: 'agentboard:auto-implement' },
        },
      },
      externalProvider: 'jira',
      externalId: 'JIRA-123',
      externalDeletedAt: null,
      claimedBy: 'runner-1',
      leaseExpiresAt: '2026-06-30T10:10:00.000Z',
      createdAt: '2026-06-30T09:00:00.000Z',
      updatedAt: '2026-06-30T09:30:00.000Z',
      context: [
        {
          name: 'acceptance.json',
          version: 2,
          content: '{"repos":["web"]}',
          createdBy: 'runner-1',
          createdAt: '2026-06-30T09:05:00.000Z',
        },
      ],
      runs: [
        {
          id: 'run-1',
          taskId: 'task-1',
          task: {
            key: '1',
            projectId: 'project-1',
          },
          workflow: 'implement',
          dedupKey: null,
          status: 'running',
          worker: 'runner-1',
          workflowConfig: { repo: 'web' },
          agentProfileId: null,
          agentProfileSnapshot: { key: 'codex-cli' },
          output: {},
          error: null,
          startedAt: '2026-06-30T09:31:00.000Z',
          finishedAt: null,
          createdAt: '2026-06-30T09:30:00.000Z',
        },
      ],
    });

    expect(task.claimedBy).toBe('runner-1');
    expect(task.leaseExpiresAt).toBe('2026-06-30T10:10:00.000Z');
    expect(task.runs?.[0]?.task?.projectId).toBe('project-1');
  });

  it('rejects Date objects in public task timestamp fields', () => {
    const parsed = ProjectTaskDetailSchema.safeParse({
      id: 'task-1',
      projectId: 'project-1',
      key: '1',
      title: 'Implement API',
      description: 'Task-scoped project routes',
      state: 'in-progress',
      metadata: {},
      externalProvider: null,
      externalId: null,
      externalDeletedAt: new Date('2026-06-30T09:40:00.000Z'),
      claimedBy: 'runner-1',
      leaseExpiresAt: new Date('2026-06-30T10:10:00.000Z'),
      createdAt: new Date('2026-06-30T09:00:00.000Z'),
      updatedAt: new Date('2026-06-30T09:30:00.000Z'),
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues.map(issue => issue.path)).toEqual([
      ['externalDeletedAt'],
      ['leaseExpiresAt'],
      ['createdAt'],
      ['updatedAt'],
    ]);
  });
});
