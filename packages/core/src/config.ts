import { parse as parseYaml } from 'yaml';
import {
  WorkflowDslSchema,
  type RawStateConfig,
  type RawWorkflowDsl,
  type StateConfig,
  type WorkflowAction,
  type WorkflowConfig,
  type JiraAdapterConfig,
} from '@agentboard/contracts';

export type {
  ClarifySlaConfig,
  JiraAdapterConfig,
  StateConfig,
  WorkflowAction,
  WorkflowConfig,
} from '@agentboard/contracts';

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  config?: WorkflowConfig;
}

const REMOVED_TECHNICAL_SCOPE_ARTIFACT = 'technical-scope.json';

function artifactBasename(value: string): string {
  return value.trim().split(/[\\/]/).pop() ?? '';
}

function isRemovedTechnicalScopeArtifact(value: unknown): boolean {
  return typeof value === 'string' && artifactBasename(value) === REMOVED_TECHNICAL_SCOPE_ARTIFACT;
}

function outputArtifactsFromWorkflowConfig(workflowConfig: Record<string, unknown> | undefined): unknown[] {
  if (!workflowConfig) return [];
  const values: unknown[] = [workflowConfig['output_artifact']];
  const outputArtifacts = workflowConfig['output_artifacts'];
  if (Array.isArray(outputArtifacts)) {
    values.push(...outputArtifacts);
  } else {
    values.push(outputArtifacts);
  }
  return values.filter(value => value !== undefined);
}

// ---- Conversion helpers ----

function convertStateConfig(raw: RawStateConfig): StateConfig {
  const result: StateConfig = {};
  if (raw.on_enter) {
    result.onEnter = {};
    if (raw.on_enter.run_workflow !== undefined) result.onEnter.runWorkflow = raw.on_enter.run_workflow;
    if (raw.on_enter.agent_profile !== undefined) result.onEnter.agentProfile = raw.on_enter.agent_profile;
    if (raw.on_enter.workflow_config !== undefined) result.onEnter.workflowConfig = raw.on_enter.workflow_config as Record<string, unknown>;
    if (raw.on_enter.mode !== undefined) result.onEnter.mode = raw.on_enter.mode;
    if (raw.on_enter.workers !== undefined) result.onEnter.workers = raw.on_enter.workers;
    if (raw.on_enter.claim_to !== undefined) result.onEnter.claimTo = raw.on_enter.claim_to;
    if (raw.on_enter.actions !== undefined) result.onEnter.actions = raw.on_enter.actions as WorkflowAction[];
  }
  if (raw.on_run_finished) {
    result.onRunFinished = {};
    if (raw.on_run_finished.actions !== undefined) {
      result.onRunFinished.actions = raw.on_run_finished.actions as WorkflowAction[];
    }
  }
  if (raw.exit) {
    result.exit = {};
    if (raw.exit.requires !== undefined) result.exit.requires = raw.exit.requires;
    if (raw.exit.to !== undefined) result.exit.to = raw.exit.to;
  }
  if (raw.transitions !== undefined) result.transitions = raw.transitions;
  if (raw.clarify_sla !== undefined) {
    result.clarifySla = {
      warnAfter: raw.clarify_sla.warn_after,
      escalateAfter: raw.clarify_sla.escalate_after,
      notify: raw.clarify_sla.notify,
    };
  }
  if (raw.repair) {
    result.repair = {
      enabled: raw.repair.enabled,
      maxAttempts: raw.repair.max_attempts,
      agentProfile: raw.repair.agent_profile,
    };
  }
  return result;
}

function convertDslToConfig(raw: RawWorkflowDsl): WorkflowConfig {
  const states: Record<string, StateConfig> = {};
  for (const [id, state] of Object.entries(raw.states)) {
    states[id] = convertStateConfig(state);
  }

  const config: WorkflowConfig = {
    name: raw.name,
    initialState: raw.initial_state,
    doneState: raw.done_state,
    states,
  };

  if (raw.adapters) {
    config.adapters = {};
    if (raw.adapters.jira) {
      config.adapters.jira = {
        project: raw.adapters.jira.project,
        statusMap: raw.adapters.jira.status_map,
      };
    }
  }
  if (raw.policy_gates) {
    config.policyGates = {
      requireGreenVerify: raw.policy_gates.require_green_verify,
      requireHumanApproval: raw.policy_gates.require_human_approval,
      targetStates: raw.policy_gates.target_states,
    };
  }

  return config;
}

// ---- Graph reachability ----

function reachableFrom(config: WorkflowConfig, startState: string): Set<string> {
  const visited = new Set<string>();
  const queue = [startState];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const state = config.states[cur];
    if (!state) continue;
    if (state.exit?.to) queue.push(state.exit.to);
    if (state.onEnter?.claimTo) queue.push(state.onEnter.claimTo);
    if (state.transitions) queue.push(...state.transitions);
  }
  return visited;
}

function hasAnyOpenState(config: WorkflowConfig): boolean {
  return Object.values(config.states).some(
    s => !s.exit?.to && (!s.transitions || s.transitions.length === 0)
  );
}

function hasPathToDone(config: WorkflowConfig): boolean {
  // If the initial_state itself is open (no declared transitions/exit), it acts
  // as a general queue entry point and can reach any state, including done.
  const initialState = config.states[config.initialState];
  if (initialState) {
    const hasExitTo = !!initialState.exit?.to;
    const hasTransitions = initialState.transitions && initialState.transitions.length > 0;
    if (!hasExitTo && !hasTransitions) return true;
  }
  const reachable = reachableFrom(config, config.initialState);
  return reachable.has(config.doneState);
}

// ---- Main parse function ----

export function parseConfig(yamlSource: string): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. YAML parse
  let raw: unknown;
  try {
    raw = parseYaml(yamlSource);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return { valid: false, errors: [`YAML parse error: ${msg}`], warnings: [] };
  }

  // 2. Schema validation
  const parsed = WorkflowDslSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push(`Schema error at ${issue.path.join('.')}: ${issue.message}`);
    }
    return { valid: false, errors, warnings };
  }

  const dsl = parsed.data;
  const config = convertDslToConfig(dsl);
  const stateIds = new Set(Object.keys(dsl.states));

  for (const [stateId, state] of Object.entries(config.states)) {
    if (outputArtifactsFromWorkflowConfig(state.onEnter?.workflowConfig).some(isRemovedTechnicalScopeArtifact)) {
      errors.push(`State '${stateId}': technical-scope.json is removed; put repo/cwd/scope in acceptance.json`);
    }

    const actionGroups = [
      ...(state.onEnter?.actions ?? []),
      ...(state.onRunFinished?.actions ?? []),
    ];
    for (const action of actionGroups) {
      if (action.type === 'artifact.validate') {
        const requestedArtifacts = [
          ...action.required,
          ...(action.acceptance ?? []),
        ];
        if (requestedArtifacts.some(isRemovedTechnicalScopeArtifact)) {
          errors.push(`State '${stateId}': artifact.validate cannot require technical-scope.json; acceptance.json is the only machine contract`);
        }
      }
      if (action.type !== 'decision.check') continue;
      if (action.mode === 'block' && (!action.areas || action.areas.length === 0)) {
        errors.push(`decision.check in state '${stateId}' with mode 'block' requires at least one area`);
      }
    }
  }

  // 3. initial_state declared
  if (!stateIds.has(dsl.initial_state)) {
    errors.push(`initial_state '${dsl.initial_state}' is not declared in states`);
  }

  // 4. done_state declared
  if (!stateIds.has(dsl.done_state)) {
    errors.push(`done_state '${dsl.done_state}' is not declared in states`);
  }

  // 5. exit.to refs
  if (dsl.policy_gates?.target_states) {
    for (const target of dsl.policy_gates.target_states) {
      if (!stateIds.has(target)) {
        errors.push(`policy_gates.target_states: '${target}' is not a declared state`);
      }
    }
  }

  for (const [id, state] of Object.entries(dsl.states)) {
    if (state.exit?.to && !stateIds.has(state.exit.to)) {
      errors.push(`State '${id}': exit.to '${state.exit.to}' is not a declared state`);
    }
    if (state.transitions) {
      for (const t of state.transitions) {
        if (!stateIds.has(t)) {
          errors.push(`State '${id}': transition target '${t}' is not a declared state`);
        }
      }
    }

    // 6. mode:queue without workers
    if (state.on_enter?.mode === 'queue' && (!state.on_enter.workers || state.on_enter.workers.length === 0)) {
      errors.push(`State '${id}': on_enter.mode 'queue' requires workers`);
    }
    if (state.on_enter?.claim_to && state.on_enter.mode !== 'queue') {
      errors.push(`State '${id}': on_enter.claim_to requires mode: queue`);
    }
    if (state.on_enter?.claim_to && !stateIds.has(state.on_enter.claim_to)) {
      errors.push(`State '${id}': on_enter.claim_to '${state.on_enter.claim_to}' is not a declared state`);
    }

    // 7. run_workflow + mode:queue conflict
    if (state.on_enter?.run_workflow && state.on_enter?.mode === 'queue') {
      errors.push(`State '${id}': on_enter cannot have both run_workflow and mode: queue`);
    }
  }

  // 8. status_map values
  if (dsl.adapters?.jira?.status_map) {
    for (const [jiraStatus, logicalState] of Object.entries(dsl.adapters.jira.status_map)) {
      if (!stateIds.has(logicalState)) {
        errors.push(`adapters.jira.status_map: '${jiraStatus}' maps to undeclared state '${logicalState}'`);
      }
    }
  }

  // If errors so far, return early before graph checks
  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  // 9. No path from initial to done
  if (!hasPathToDone(config)) {
    errors.push(`No path from initial_state '${config.initialState}' to done_state '${config.doneState}'`);
  }

  // 10. Unreachable states
  const anyOpen = hasAnyOpenState(config);
  const reachable = reachableFrom(config, config.initialState);
  for (const id of stateIds) {
    if (!reachable.has(id)) {
      if (anyOpen) {
        warnings.push(`State '${id}' may be unreachable (open-transition graph — cannot prove reachability)`);
      } else {
        errors.push(`State '${id}' is unreachable from initial_state '${config.initialState}'`);
      }
    }
  }

  // 11. Warnings: state with no inbound and no outbound
  for (const [id, state] of Object.entries(dsl.states)) {
    const hasOutbound = (state.exit?.to ?? null) !== null || (state.transitions && state.transitions.length > 0);
    const hasInbound = Object.entries(dsl.states).some(([otherId, other]) => {
      if (otherId === id) return false;
      return other.exit?.to === id || (other.transitions && other.transitions.includes(id));
    }) || id === dsl.initial_state;
    if (!hasInbound && !hasOutbound) {
      warnings.push(`State '${id}' has no inbound and no outbound transitions`);
    }

    // 12. exit.requires on a state without exit.to
    if (state.exit?.requires && !state.exit?.to) {
      warnings.push(`State '${id}': exit.requires set but no exit.to target`);
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings, config };
  }

  return { valid: true, errors: [], warnings, config };
}

// ---- allowedTransitions ----

export function allowedTransitions(config: WorkflowConfig, fromState: string): string[] | 'any' {
  const state = config.states[fromState];
  if (!state) return 'any';

  const hasExitTo = !!state.exit?.to;
  const hasTransitions = state.transitions && state.transitions.length > 0;

  if (!hasExitTo && !hasTransitions) {
    return 'any';
  }

  const result: string[] = [];
  if (state.exit?.to) result.push(state.exit.to);
  if (state.transitions) result.push(...state.transitions);
  return result;
}
