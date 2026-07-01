import type { WorkflowConfig } from '../config.js';

export type PolicyGateReason =
  | 'missing_green_verify'
  | 'latest_verify_failed'
  | 'missing_human_approval';

export interface PolicyGateDecision {
  enabled: boolean;
  allowed: boolean;
  reasons: PolicyGateReason[];
  evidence: {
    latestVerifyEventType?: 'workflow.verify_passed' | 'workflow.verify_failed' | null;
    latestVerifyTrust?: 'self_reported' | 'attested' | null;
    humanApprovalActor?: string | null;
  };
}

export interface PolicyGateLatestVerifyEvent {
  type: 'workflow.verify_passed' | 'workflow.verify_failed';
  trust: 'self_reported' | 'attested' | null;
}

export interface EvaluatePolicyGateDecisionInput {
  config: WorkflowConfig;
  to: string;
  actor: string;
  latestVerifyEvent: PolicyGateLatestVerifyEvent | null;
}

export function targetStates(config: WorkflowConfig): string[] {
  const configured = config.policyGates?.targetStates?.filter(Boolean);
  return configured && configured.length > 0 ? configured : [config.doneState];
}

export function isPolicyGateEnabledForTarget(config: WorkflowConfig, to: string): boolean {
  const policy = config.policyGates;
  if (!policy?.requireGreenVerify && !policy?.requireHumanApproval) return false;
  return targetStates(config).includes(to);
}

function isPolicyGateAutomationActor(actor: string): boolean {
  const normalized = actor.trim().toLowerCase();
  return normalized === ''
    || normalized === 'system'
    || normalized === 'runner'
    || normalized.startsWith('worker')
    || normalized.endsWith('-adapter')
    || normalized.endsWith('-worker');
}

export function evaluatePolicyGateDecision(
  input: EvaluatePolicyGateDecisionInput,
): PolicyGateDecision {
  if (!isPolicyGateEnabledForTarget(input.config, input.to)) {
    return {
      enabled: false,
      allowed: true,
      reasons: [],
      evidence: {},
    };
  }

  const reasons: PolicyGateReason[] = [];
  const evidence: PolicyGateDecision['evidence'] = {};

  if (input.config.policyGates?.requireGreenVerify) {
    evidence.latestVerifyEventType = input.latestVerifyEvent?.type ?? null;
    evidence.latestVerifyTrust = input.latestVerifyEvent?.trust ?? null;

    if (input.latestVerifyEvent?.type === 'workflow.verify_failed') {
      reasons.push('latest_verify_failed');
    } else if (input.latestVerifyEvent?.type !== 'workflow.verify_passed') {
      reasons.push('missing_green_verify');
    }
  }

  if (input.config.policyGates?.requireHumanApproval) {
    if (isPolicyGateAutomationActor(input.actor)) {
      evidence.humanApprovalActor = null;
      reasons.push('missing_human_approval');
    } else {
      evidence.humanApprovalActor = input.actor;
    }
  }

  return {
    enabled: true,
    allowed: reasons.length === 0,
    reasons,
    evidence,
  };
}
