import type { WorkflowAction, WorkflowConfig } from '../config.js';

export type DecisionCheckAction = Extract<WorkflowAction, { type: 'decision.check' }>;

export type DecisionCheckPayload = Record<string, unknown> & {
  mode: 'warn' | 'block';
  from: string;
  to: string;
  missingAreas: string[];
  area: string;
  reason: 'No accepted design decision covers required areas';
};

export type DecisionCheckDecision =
  | {
    mode: 'warn';
    eventType: 'decision.check_warning';
    payload: DecisionCheckPayload;
    blocked: false;
    errorMessage: null;
  }
  | {
    mode: 'block';
    eventType: 'decision.check_blocked';
    payload: DecisionCheckPayload;
    blocked: true;
    errorMessage: string;
  };

export function decisionCheckActionsForExit(
  config: WorkflowConfig,
  state: string,
): DecisionCheckAction[] {
  const stateConfig = config.states[state];
  return [
    ...(stateConfig?.onEnter?.actions ?? []),
    ...(stateConfig?.onRunFinished?.actions ?? []),
  ].filter((action): action is DecisionCheckAction => action.type === 'decision.check');
}

export function normalizeDecisionCheckAreas(
  areas: Iterable<string | null | undefined>,
): string[] {
  return [...new Set(
    [...areas]
      .map(area => area?.trim() ?? '')
      .filter(Boolean),
  )];
}

export function evaluateDecisionCheck(input: {
  action: DecisionCheckAction;
  from: string;
  to: string;
  missingAreas: Iterable<string | null | undefined>;
}): DecisionCheckDecision | null {
  const missingAreas = normalizeDecisionCheckAreas(input.missingAreas);
  if (missingAreas.length === 0) return null;

  const mode = input.action.mode ?? 'warn';
  const payload: DecisionCheckPayload = {
    mode,
    from: input.from,
    to: input.to,
    missingAreas,
    area: missingAreas[0]!,
    reason: 'No accepted design decision covers required areas',
  };

  if (mode === 'block') {
    return {
      mode,
      eventType: 'decision.check_blocked',
      payload,
      blocked: true,
      errorMessage:
        `Transition from '${input.from}' to '${input.to}' blocked by decision.check: `
        + `missing accepted ADRs for ${missingAreas.join(', ')}`,
    };
  }

  return {
    mode,
    eventType: 'decision.check_warning',
    payload,
    blocked: false,
    errorMessage: null,
  };
}
