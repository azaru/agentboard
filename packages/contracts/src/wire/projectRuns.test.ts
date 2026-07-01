import { describe, expect, it } from 'vitest';
import {
  FinishRunPayloadSchema,
  PendingRunSchema,
  RunDetailSchema,
  RunListQuerySchema,
  RunStartInputSchema,
  RunUsageSchema,
  WorkItemSchema,
} from './projectRuns.js';

describe('RunListQuerySchema', () => {
  it('parses canonical run list filters', () => {
    const query = RunListQuerySchema.parse({
      status: 'pending',
      workflow: 'implement',
      task: '1',
      project: 'api-project',
    });

    expect(query).toEqual({
      status: 'pending',
      workflow: 'implement',
      task: '1',
      project: 'api-project',
    });
  });

  it('rejects unknown run statuses', () => {
    const parsed = RunListQuerySchema.safeParse({ status: 'queued' });

    expect(parsed.success).toBe(false);
  });
});

describe('RunStartInputSchema', () => {
  it('parses the public start-run body', () => {
    const input = RunStartInputSchema.parse({ worker: 'runner-1' });

    expect(input.worker).toBe('runner-1');
  });
});

describe('PendingRunSchema', () => {
  it('parses the public pending-run DTO shape', () => {
    const run = PendingRunSchema.parse({
      id: 'run-1',
      taskId: 'task-1',
      task: { key: 'SOFT-1', projectId: 'project-1' },
      workflow: 'implement',
      dedupKey: null,
      status: 'pending',
      worker: null,
      workflowConfig: { repo: 'api' },
      agentProfileId: 'profile-1',
      agentProfileSnapshot: { key: 'default-implementer' },
      output: {},
      error: null,
      startedAt: null,
      finishedAt: null,
      createdAt: '2026-06-30T10:00:00.000Z',
    });

    expect(run.task.projectId).toBe('project-1');
    expect(run.status).toBe('pending');
  });
});

describe('RunDetailSchema', () => {
  it('parses the public run detail DTO shape', () => {
    const run = RunDetailSchema.parse({
      id: 'run-2',
      taskId: 'task-2',
      task: { key: 'SOFT-2', projectId: 'project-1' },
      workflow: 'clarify',
      dedupKey: 'clarify:task-2',
      status: 'waiting_on_human',
      worker: 'runner-1',
      workflowConfig: { output_artifact: 'refined-spec.md' },
      agentProfileId: null,
      agentProfileSnapshot: { key: 'business-clarifier' },
      output: { question: 'Which region?' },
      error: null,
      startedAt: '2026-06-30T10:05:00.000Z',
      finishedAt: '2026-06-30T10:06:00.000Z',
      createdAt: '2026-06-30T10:00:00.000Z',
    });

    expect(run.worker).toBe('runner-1');
    expect(run.startedAt).toBe('2026-06-30T10:05:00.000Z');
  });

  it('rejects Date objects for public timestamp fields', () => {
    const parsed = RunDetailSchema.safeParse({
      id: 'run-2',
      taskId: 'task-2',
      workflow: 'clarify',
      status: 'running',
      worker: 'runner-1',
      workflowConfig: {},
      error: null,
      startedAt: new Date('2026-06-30T10:05:00.000Z'),
      finishedAt: new Date('2026-06-30T10:06:00.000Z'),
      createdAt: new Date('2026-06-30T10:00:00.000Z'),
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues.map(issue => issue.path)).toEqual([
      ['startedAt'],
      ['finishedAt'],
      ['createdAt'],
    ]);
  });
});

describe('RunUsageSchema', () => {
  it('parses public run usage without cost accounting', () => {
    const usage = RunUsageSchema.parse({
      tokens: {
        input: 1200,
        output: 340,
        total: 1540,
      },
      latencyMs: 18250,
      source: 'codex-cli',
    });

    expect(usage.tokens?.total).toBe(1540);
  });
});

describe('WorkItemSchema', () => {
  it('parses the public work-item DTO shape', () => {
    const workItem = WorkItemSchema.parse({
      run: {
        id: 'run-3',
        taskId: 'task-3',
        workflow: 'clarify',
        status: 'pending',
        worker: null,
        workflowConfig: { context_sources: ['project.docs'] },
        agentProfileSnapshot: { key: 'business-clarifier' },
        output: {},
        error: null,
        startedAt: null,
        finishedAt: null,
        createdAt: '2026-06-30T11:00:00.000Z',
      },
      task: {
        id: 'task-3',
        projectId: 'project-1',
        key: 'SOFT-3',
        title: 'Clarify billing',
        description: 'Need regional billing rules',
        state: 'clarify-business',
        metadata: {},
        externalProvider: 'jira',
        externalId: 'AB-3',
        externalDeletedAt: null,
        claimedBy: null,
        leaseExpiresAt: null,
        createdAt: '2026-06-30T10:00:00.000Z',
        updatedAt: '2026-06-30T10:30:00.000Z',
        context: [],
        runs: [],
      },
      workflowConfig: { output_artifact: 'refined-spec.md' },
      agentProfileSnapshot: { key: 'business-clarifier' },
      contextDocs: [
        {
          name: 'existing-notes.md',
          version: 1,
          content: 'Existing task context',
          createdBy: 'worker-1',
          createdAt: '2026-06-30T10:15:00.000Z',
        },
      ],
      contextEvidence: [
        {
          sourceKey: 'project.docs',
          provider: 'agentboard-context',
          kind: 'documentation',
          title: 'Billing guide',
          content: 'Use EMEA tax rules.',
          score: 0.98,
        },
      ],
      documentation: [
        {
          id: 'page-1',
          title: 'Billing guide',
          url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/1',
          spaceKey: 'ENG',
          score: 0.98,
          content: 'Use EMEA tax rules.',
        },
      ],
      comments: [
        {
          id: 'comment-1',
          taskId: 'task-3',
          author: 'requester',
          body: 'Need this for EMEA first.',
          externalId: null,
          createdAt: '2026-06-30T10:20:00.000Z',
        },
      ],
      conversation: [
        {
          id: 'comment-1',
          taskId: 'task-3',
          author: 'requester',
          body: 'Need this for EMEA first.',
          externalId: null,
          createdAt: '2026-06-30T10:20:00.000Z',
        },
      ],
      previousRuns: [
        {
          id: 'run-previous',
          taskId: 'task-3',
          task: { key: 'SOFT-3', projectId: 'project-1' },
          workflow: 'clarify',
          dedupKey: null,
          status: 'waiting_on_human',
          worker: 'runner-1',
          workflowConfig: {},
          agentProfileId: null,
          agentProfileSnapshot: { key: 'business-clarifier' },
          output: { question: 'Which region?' },
          error: null,
          startedAt: '2026-06-30T09:00:00.000Z',
          finishedAt: '2026-06-30T09:05:00.000Z',
          createdAt: '2026-06-30T08:55:00.000Z',
        },
      ],
    });

    expect(workItem.documentation[0]?.spaceKey).toBe('ENG');
    expect(workItem.previousRuns[0]?.task?.projectId).toBe('project-1');
  });
});

describe('FinishRunPayloadSchema', () => {
  it('parses the public finish-run payload DTO shape', () => {
    const payload = FinishRunPayloadSchema.parse({
      worker: 'runner-1',
      status: 'succeeded',
      output: { ok: true },
      usage: {
        tokens: { input: 10, output: 5, total: 15 },
        latencyMs: 3200,
        source: 'codex-cli',
      },
      error: 'ignored by succeeded consumers',
      artifacts: [
        {
          name: 'refined-spec.md',
          content: '# Refined spec',
          mimeType: 'text/markdown',
        },
      ],
      comments: [
        { body: 'Attached refined spec.' },
      ],
      head: {
        branch: 'agentboard/SOFT-3-run-3',
        sha: 'abc123',
        remoteUrl: 'https://github.com/acme/api.git',
        baseBranch: 'main',
      },
      verification: {
        passed: true,
        checks: [
          {
            id: 'manual-review',
            name: 'manual review',
            passed: true,
            status: 'skipped',
            type: 'manual',
            details: 'Recorded by acceptance criteria',
          },
        ],
      },
    });

    expect(payload.artifacts?.[0]?.mimeType).toBe('text/markdown');
    expect(payload.verification?.checks?.[0]?.id).toBe('manual-review');
  });

  it('rejects invalid finish statuses', () => {
    const parsed = FinishRunPayloadSchema.safeParse({
      worker: 'runner-1',
      status: 'pending',
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues.map(issue => issue.path)).toEqual([['status']]);
  });

  it('rejects malformed artifact entries', () => {
    const parsed = FinishRunPayloadSchema.safeParse({
      worker: 'runner-1',
      status: 'succeeded',
      artifacts: [{ name: 'refined-spec.md' }],
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues.map(issue => issue.path)).toEqual([['artifacts', 0, 'content']]);
  });

  it('rejects malformed comment entries', () => {
    const parsed = FinishRunPayloadSchema.safeParse({
      worker: 'runner-1',
      status: 'succeeded',
      comments: [{}],
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues.map(issue => issue.path)).toEqual([['comments', 0, 'body']]);
  });

  it('rejects malformed head payloads', () => {
    const parsed = FinishRunPayloadSchema.safeParse({
      worker: 'runner-1',
      status: 'succeeded',
      head: { branch: 'agentboard/SOFT-3-run-3' },
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues.map(issue => issue.path)).toEqual([['head', 'sha']]);
  });
});
