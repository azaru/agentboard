import type { Db, Task } from './types.js';
import type { WorkflowConfig } from './config.js';
import {
  evaluatePolicyGateDecision,
  isPolicyGateEnabledForTarget,
  type PolicyGateDecision,
  type PolicyGateLatestVerifyEvent,
  type PolicyGateReason,
} from './domain/policyGates.js';

export type { PolicyGateDecision, PolicyGateReason } from './domain/policyGates.js';

async function latestVerifyEvent(
  db: Db,
  taskId: string
): Promise<PolicyGateLatestVerifyEvent | null> {
  const res = await db.query<PolicyGateLatestVerifyEvent>(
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
  let lastEvent: PolicyGateLatestVerifyEvent | null = null;

  if (
    isPolicyGateEnabledForTarget(input.config, input.to) &&
    input.config.policyGates?.requireGreenVerify
  ) {
    lastEvent = await latestVerifyEvent(input.db, input.task.id);
  }

  return evaluatePolicyGateDecision({
    config: input.config,
    to: input.to,
    actor: input.actor,
    latestVerifyEvent: lastEvent,
  });
}
