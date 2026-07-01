import { describe, expect, it } from 'vitest';
import type { WorkflowConfig } from '../config.js';
import {
  evaluatePolicyGateDecision,
  isPolicyGateEnabledForTarget,
  targetStates,
} from './policyGates.js';

describe('policyGates domain evaluator', () => {
  it('is a no-op when policy gates are disabled', () => {
    expect(evaluatePolicyGateDecision({
      config: workflow({ policyGates: undefined }),
      to: 'done',
      actor: 'github-prs-adapter',
      latestVerifyEvent: null,
    })).toEqual({
      enabled: false,
      allowed: true,
      reasons: [],
      evidence: {},
    });
  });

  it('defaults policy targets to the done state', () => {
    const config = workflow({
      policyGates: {
        requireGreenVerify: true,
        requireHumanApproval: false,
      },
    });

    expect(targetStates(config)).toEqual(['done']);
    expect(isPolicyGateEnabledForTarget(config, 'done')).toBe(true);
    expect(isPolicyGateEnabledForTarget(config, 'review')).toBe(false);
  });

  it('uses explicit target states when configured', () => {
    const config = workflow({
      states: {
        review: { transitions: ['release'] },
        release: { transitions: ['done'] },
        done: {},
      },
      policyGates: {
        requireGreenVerify: true,
        requireHumanApproval: false,
        targetStates: ['release'],
      },
    });

    expect(targetStates(config)).toEqual(['release']);
    expect(isPolicyGateEnabledForTarget(config, 'release')).toBe(true);
    expect(isPolicyGateEnabledForTarget(config, 'done')).toBe(false);
  });

  it('blocks when green verify is required but missing', () => {
    expect(evaluatePolicyGateDecision({
      config: workflow({
        policyGates: {
          requireGreenVerify: true,
          requireHumanApproval: false,
        },
      }),
      to: 'done',
      actor: 'alice',
      latestVerifyEvent: null,
    })).toEqual({
      enabled: true,
      allowed: false,
      reasons: ['missing_green_verify'],
      evidence: {
        latestVerifyEventType: null,
        latestVerifyTrust: null,
      },
    });
  });

  it('blocks when the latest verify failed', () => {
    expect(evaluatePolicyGateDecision({
      config: workflow({
        policyGates: {
          requireGreenVerify: true,
          requireHumanApproval: false,
        },
      }),
      to: 'done',
      actor: 'alice',
      latestVerifyEvent: {
        type: 'workflow.verify_failed',
        trust: null,
      },
    })).toEqual({
      enabled: true,
      allowed: false,
      reasons: ['latest_verify_failed'],
      evidence: {
        latestVerifyEventType: 'workflow.verify_failed',
        latestVerifyTrust: null,
      },
    });
  });

  it('blocks automation actors when human approval is required', () => {
    expect(evaluatePolicyGateDecision({
      config: workflow({
        policyGates: {
          requireGreenVerify: false,
          requireHumanApproval: true,
        },
      }),
      to: 'done',
      actor: 'github-prs-adapter',
      latestVerifyEvent: null,
    })).toEqual({
      enabled: true,
      allowed: false,
      reasons: ['missing_human_approval'],
      evidence: {
        humanApprovalActor: null,
      },
    });
  });

  it('allows human actors when human approval is required', () => {
    expect(evaluatePolicyGateDecision({
      config: workflow({
        policyGates: {
          requireGreenVerify: false,
          requireHumanApproval: true,
        },
      }),
      to: 'done',
      actor: 'alice',
      latestVerifyEvent: null,
    })).toEqual({
      enabled: true,
      allowed: true,
      reasons: [],
      evidence: {
        humanApprovalActor: 'alice',
      },
    });
  });
});

function workflow(overrides: Partial<WorkflowConfig> = {}): WorkflowConfig {
  return {
    name: 'policy-gates-domain-test',
    initialState: 'review',
    doneState: 'done',
    states: {
      review: { transitions: ['done'] },
      done: {},
    },
    ...overrides,
  };
}
