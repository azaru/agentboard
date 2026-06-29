import { describe, expect, it, vi } from 'vitest';
import {
  evaluatePolicyGates,
  type Db,
  type Task,
  type WorkflowConfig,
} from './index.js';

describe('policy gates', () => {
  it('is a no-op when policy is disabled', async () => {
    const query = vi.fn();
    const decision = await evaluatePolicyGates({
      db: { query } as unknown as Db,
      config: workflow({ policyGates: undefined }),
      task: task(),
      from: 'review',
      to: 'done',
      actor: 'github-prs-adapter',
    });

    expect(decision).toMatchObject({ enabled: false, allowed: true, reasons: [] });
    expect(query).not.toHaveBeenCalled();
  });

  it('blocks when green verify is required but missing', async () => {
    const decision = await evaluatePolicyGates({
      db: dbWithVerify(null),
      config: workflow(),
      task: task(),
      from: 'review',
      to: 'done',
      actor: 'alice',
    });

    expect(decision).toMatchObject({
      enabled: true,
      allowed: false,
      reasons: ['missing_green_verify'],
      evidence: { latestVerifyEventType: null, humanApprovalActor: 'alice' },
    });
  });

  it('blocks when latest verify failed', async () => {
    const decision = await evaluatePolicyGates({
      db: dbWithVerify('workflow.verify_failed'),
      config: workflow(),
      task: task(),
      from: 'review',
      to: 'done',
      actor: 'alice',
    });

    expect(decision.reasons).toEqual(['latest_verify_failed']);
    expect(decision.allowed).toBe(false);
  });

  it('blocks automation actors when human approval is required', async () => {
    const decision = await evaluatePolicyGates({
      db: dbWithVerify('workflow.verify_passed'),
      config: workflow(),
      task: task(),
      from: 'review',
      to: 'done',
      actor: 'github-prs-adapter',
    });

    expect(decision.reasons).toEqual(['missing_human_approval']);
    expect(decision.allowed).toBe(false);
  });

  it('allows when green verify and human approval are present', async () => {
    const decision = await evaluatePolicyGates({
      db: dbWithVerify('workflow.verify_passed'),
      config: workflow(),
      task: task(),
      from: 'review',
      to: 'done',
      actor: 'alice',
    });

    expect(decision).toMatchObject({
      enabled: true,
      allowed: true,
      reasons: [],
      evidence: {
        latestVerifyEventType: 'workflow.verify_passed',
        humanApprovalActor: 'alice',
      },
    });
  });

  it('blocks self-reported verify when attested trust is required', async () => {
    const decision = await evaluatePolicyGates({
      db: dbWithVerify('workflow.verify_passed', 'self_reported'),
      config: workflow({
        policyGates: {
          requireGreenVerify: true,
          requireHumanApproval: true,
          verifyTrust: 'attested',
          targetStates: ['done'],
        },
      }),
      task: task(),
      from: 'review',
      to: 'done',
      actor: 'alice',
    });

    expect(decision.reasons).toEqual(['missing_attested_verify']);
    expect(decision.evidence.latestVerifyTrust).toBe('self_reported');
  });

  it('allows attested verify when attested trust is required', async () => {
    const decision = await evaluatePolicyGates({
      db: dbWithVerify('workflow.verify_passed', 'attested'),
      config: workflow({
        policyGates: {
          requireGreenVerify: true,
          requireHumanApproval: true,
          verifyTrust: 'attested',
          targetStates: ['done'],
        },
      }),
      task: task(),
      from: 'review',
      to: 'done',
      actor: 'alice',
    });

    expect(decision.reasons).toEqual([]);
    expect(decision.allowed).toBe(true);
  });
});

function dbWithVerify(
  type: 'workflow.verify_passed' | 'workflow.verify_failed' | null,
  trust: 'self_reported' | 'attested' | null = null,
): Db {
  return {
    query: vi.fn(async () => ({ rows: type ? [{ type, trust }] : [] })),
  } as unknown as Db;
}

function workflow(overrides: Partial<WorkflowConfig> = {}): WorkflowConfig {
  return {
    name: 'policy-test',
    initialState: 'review',
    doneState: 'done',
    states: {
      review: { transitions: ['done'] },
      done: {},
    },
    policyGates: {
      requireGreenVerify: true,
      requireHumanApproval: true,
      targetStates: ['done'],
    },
    ...overrides,
  };
}

function task(): Task {
  const now = new Date('2026-06-25T10:00:00Z');
  return {
    id: 'task-1',
    projectId: 'project-1',
    key: '1',
    title: 'Policy task',
    description: '',
    state: 'review',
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
