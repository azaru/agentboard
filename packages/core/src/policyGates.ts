import type { Db, Task } from './types.js';
import type { WorkflowConfig } from './config.js';

export type PolicyGateReason =
  | 'missing_green_verify'
  | 'latest_verify_failed'
  | 'missing_attested_verify'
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

type VerifyEventRow = {
  type: 'workflow.verify_passed' | 'workflow.verify_failed';
  trust: 'self_reported' | 'attested' | null;
};

function targetStates(config: WorkflowConfig): string[] {
  const configured = config.policyGates?.targetStates?.filter(Boolean);
  return configured && configured.length > 0 ? configured : [config.doneState];
}

function isPolicyEnabledForTarget(config: WorkflowConfig, to: string): boolean {
  const policy = config.policyGates;
  if (!policy?.requireGreenVerify && !policy?.requireHumanApproval) return false;
  return targetStates(config).includes(to);
}

function isAutomationActor(actor: string): boolean {
  const normalized = actor.trim().toLowerCase();
  return normalized === ''
    || normalized === 'system'
    || normalized === 'runner'
    || normalized.startsWith('worker')
    || normalized.endsWith('-adapter')
    || normalized.endsWith('-worker');
}

async function latestVerifyEvent(
  db: Db,
  taskId: string
): Promise<VerifyEventRow | null> {
  const res = await db.query<VerifyEventRow>(
    `SELECT type, payload->>'trust' AS trust
     FROM events
     WHERE task_id = $1
       AND type IN ('workflow.verify_passed', 'workflow.verify_failed')
     ORDER BY occurred_at DESC, id DESC
     LIMIT 1`,
    [taskId]
  );
  return res.rows[0] ?? null;
}

export async function evaluatePolicyGates(input: {
  db: Db;
  config: WorkflowConfig;
  task: Task;
  from: string;
  to: string;
  actor: string;
}): Promise<PolicyGateDecision> {
  if (!isPolicyEnabledForTarget(input.config, input.to)) {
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
    const lastEvent = await latestVerifyEvent(input.db, input.task.id);
    evidence.latestVerifyEventType = lastEvent?.type ?? null;
    evidence.latestVerifyTrust = lastEvent?.trust ?? null;
    if (lastEvent?.type === 'workflow.verify_failed') {
      reasons.push('latest_verify_failed');
    } else if (lastEvent?.type !== 'workflow.verify_passed') {
      reasons.push('missing_green_verify');
    } else if (
      input.config.policyGates.verifyTrust === 'attested' &&
      lastEvent.trust !== 'attested'
    ) {
      reasons.push('missing_attested_verify');
    }
  }

  if (input.config.policyGates?.requireHumanApproval) {
    if (isAutomationActor(input.actor)) {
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
