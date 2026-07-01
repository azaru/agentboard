import type { WorkflowConfig } from '../config.js';
import { allowedTransitions } from '../config.js';
import { InvalidTransitionError } from '../errors.js';

export interface TransitionPrincipal {
  name: string;
  role?: string;
}

export type TransitionActor = string | TransitionPrincipal;

export interface ExternalTransitionTaskLike {
  externalProvider: string | null;
  externalId: string | null;
}

export type ExitRequirementReason =
  | 'human_approval_required'
  | 'checklist_incomplete';

export interface HumanApproveExitRequirementEvidence {
  requirement: 'human_approve';
  principal: TransitionPrincipal;
}

export interface ChecklistExitRequirementEvidence {
  requirement: 'checklist';
  requiredItems: string[];
  checkedItems: string[];
  missingItems: string[];
  principal: TransitionPrincipal;
}

export type ExitRequirementEvidence =
  | HumanApproveExitRequirementEvidence
  | ChecklistExitRequirementEvidence;

export interface ExitRequirementDecision {
  allowed: boolean;
  eventType: 'exit.requirement_allowed' | 'exit.requirement_blocked';
  reason: ExitRequirementReason | null;
  evidence: ExitRequirementEvidence;
  payload: Record<string, unknown> & {
    from: string;
    to: string;
    reason: ExitRequirementReason | null;
  } & ExitRequirementEvidence;
}

export interface ExitRequirementEvaluationInput {
  config: WorkflowConfig;
  from: string;
  to: string;
  principal: TransitionPrincipal;
  checkedChecklistItems?: Iterable<string>;
}

export function normalizeTransitionPrincipal(actor: TransitionActor): TransitionPrincipal {
  return typeof actor === 'string' ? { name: actor } : actor;
}

export function isAutomationPrincipal(principal: TransitionPrincipal): boolean {
  const role = principal.role?.trim().toLowerCase();
  const name = principal.name.trim().toLowerCase();
  return role === 'adapter' ||
    name === '' ||
    name === 'system' ||
    name === 'runner' ||
    name.startsWith('worker') ||
    name.startsWith('runner-') ||
    name.endsWith('-adapter') ||
    name.endsWith('-worker');
}

export function shouldMirrorExternalTransition(
  task: ExternalTransitionTaskLike,
  principal: TransitionPrincipal,
): boolean {
  if (!task.externalProvider || !task.externalId) return false;
  const actor = principal.name.trim().toLowerCase();
  const provider = task.externalProvider.trim().toLowerCase();
  return actor !== provider &&
    actor !== `${provider}-adapter` &&
    actor !== `${provider}-sync`;
}

export function validateDeclaredTransition(
  config: WorkflowConfig,
  from: string,
  to: string,
  label?: string,
): void {
  const allowed = allowedTransitions(config, from);
  if (allowed !== 'any' && !allowed.includes(to)) {
    throw new InvalidTransitionError(
      `Transition from '${from}' to ${label ?? `'${to}'`} is not allowed`,
    );
  }
  if (!config.states[to]) {
    throw new InvalidTransitionError(`State '${to}' is not declared in project config`);
  }
}

export function claimTransitionTarget(config: WorkflowConfig, state: string): string | null {
  const onEnter = config.states[state]?.onEnter;
  if (onEnter?.mode !== 'queue') return null;
  return typeof onEnter.claimTo === 'string' && onEnter.claimTo.trim().length > 0
    ? onEnter.claimTo
    : null;
}

export function evaluateExitRequirement(
  input: ExitRequirementEvaluationInput,
): ExitRequirementDecision | null {
  const requirement = input.config.states[input.from]?.exit?.requires;
  if (requirement === undefined) return null;

  if (requirement === 'human_approve') {
    const allowed = !isAutomationPrincipal(input.principal);
    const reason = allowed ? null : 'human_approval_required';
    const evidence: HumanApproveExitRequirementEvidence = {
      requirement: 'human_approve',
      principal: input.principal,
    };
    return {
      allowed,
      eventType: allowed ? 'exit.requirement_allowed' : 'exit.requirement_blocked',
      reason,
      evidence,
      payload: {
        from: input.from,
        to: input.to,
        reason,
        ...evidence,
      },
    };
  }

  const requiredItems = requirement.checklist;
  const checkedItems = [...(input.checkedChecklistItems ?? [])];
  const checkedSet = new Set(checkedItems);
  const missingItems = requiredItems.filter(item => !checkedSet.has(item));
  const allowed = missingItems.length === 0;
  const reason = allowed ? null : 'checklist_incomplete';
  const evidence: ChecklistExitRequirementEvidence = {
    requirement: 'checklist',
    requiredItems,
    checkedItems,
    missingItems,
    principal: input.principal,
  };
  return {
    allowed,
    eventType: allowed ? 'exit.requirement_allowed' : 'exit.requirement_blocked',
    reason,
    evidence,
    payload: {
      from: input.from,
      to: input.to,
      reason,
      ...evidence,
    },
  };
}
