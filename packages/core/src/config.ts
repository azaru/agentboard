import { z } from 'zod';
import { parse as parseYaml } from 'yaml';

// ---- Zod Schema (snake_case input, mapped to camelCase output) ----

const WorkflowConfigSchema = z.record(z.unknown());
const ClarifySlaDurationSchema = z.union([
  z.number().positive(),
  z.string().trim().regex(/^\d+\s*(ms|s|m|h|d)$/),
]);
const ClarifySlaNotifySchema = z.union([
  z.boolean(),
  z.object({
    comment: z.boolean().optional(),
    message: z.string().trim().min(1).optional(),
  }).strict(),
]);
const ClarifySlaSchema = z.object({
  warn_after: ClarifySlaDurationSchema.optional(),
  escalate_after: ClarifySlaDurationSchema.optional(),
  notify: ClarifySlaNotifySchema.optional(),
}).strict().refine(value => value.warn_after !== undefined || value.escalate_after !== undefined, {
  message: 'clarify_sla requires warn_after or escalate_after',
});

const WorkflowActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('context.prepare'),
    sources: z.array(z.string()).optional(),
  }).strict(),
  z.object({
    type: z.literal('decision.check'),
    areas: z.array(z.string()).optional(),
    mode: z.enum(['warn', 'block']).optional(),
  }).strict(),
  z.object({
    type: z.literal('artifact.validate'),
    required: z.array(z.string()),
    acceptance: z.array(z.string()).optional(),
  }).strict(),
  z.object({
    type: z.literal('artifact.verify'),
    required: z.boolean().optional(),
    acceptance: z.string().optional(),
  }).strict(),
  z.object({
    type: z.literal('documentation.publish'),
    artifacts: z.array(z.string()).optional(),
  }).strict(),
  z.object({
    type: z.literal('comment.mirror'),
  }).strict(),
]);

const AgentProfileRoutingRuleSchema = z.object({
  task_type: z.string().optional(),
  task_types: z.array(z.string()).optional(),
  agent_profile: z.string(),
}).strict();

const AgentProfileRoutingSchema = z.object({
  fallback_agent_profile: z.string().optional(),
  rules: z.array(AgentProfileRoutingRuleSchema),
}).strict();

const OnEnterSchema = z.object({
  run_workflow: z.string().optional(),
  agent_profile: z.string().optional(),
  agent_profile_routing: AgentProfileRoutingSchema.optional(),
  workflow_config: WorkflowConfigSchema.optional(),
  mode: z.literal('queue').optional(),
  workers: z.array(z.enum(['human', 'agent'])).optional(),
  claim_to: z.string().optional(),
  actions: z.array(WorkflowActionSchema).optional(),
}).strict();

const OnRunFinishedSchema = z.object({
  actions: z.array(WorkflowActionSchema).optional(),
}).strict();

const ExitSchema = z.object({
  requires: z.union([
    z.literal('human_approve'),
    z.object({ checklist: z.array(z.string()) }).strict(),
  ]).optional(),
  to: z.string().optional(),
}).strict();

const StateConfigSchema = z.object({
  on_enter: OnEnterSchema.optional(),
  on_run_finished: OnRunFinishedSchema.optional(),
  exit: ExitSchema.optional(),
  transitions: z.array(z.string()).optional(),
  clarify_sla: ClarifySlaSchema.optional(),
  repair: z.object({
    enabled: z.boolean().optional(),
    max_attempts: z.number().int().positive().optional(),
    agent_profile: z.string().optional(),
  }).strict().optional(),
}).strict();

const JiraAdapterConfigSchema = z.object({
  project: z.string(),
  status_map: z.record(z.string()),
}).strict();

const AdaptersSchema = z.object({
  jira: JiraAdapterConfigSchema.optional(),
}).strict();

const PolicyGatesSchema = z.object({
  require_green_verify: z.boolean().optional(),
  require_human_approval: z.boolean().optional(),
  verify_trust: z.enum(['self_reported', 'attested']).optional(),
  target_states: z.array(z.string()).optional(),
}).strict();

const WorkflowDslSchema = z.object({
  name: z.string(),
  initial_state: z.string(),
  done_state: z.string(),
  states: z.record(StateConfigSchema),
  adapters: AdaptersSchema.optional(),
  policy_gates: PolicyGatesSchema.optional(),
}).strict();

// ---- TypeScript types (camelCase) ----

export interface WorkflowConfig {
  name: string;
  initialState: string;
  doneState: string;
  states: Record<string, StateConfig>;
  adapters?: { jira?: JiraAdapterConfig };
  policyGates?: {
    requireGreenVerify?: boolean;
    requireHumanApproval?: boolean;
    verifyTrust?: 'self_reported' | 'attested';
    targetStates?: string[];
  };
}

export interface StateConfig {
  onEnter?: {
    runWorkflow?: string;
    agentProfile?: string;
    agentProfileRouting?: AgentProfileRouting;
    workflowConfig?: Record<string, unknown>;
    mode?: 'queue';
    workers?: ('human' | 'agent')[];
    claimTo?: string;
    actions?: WorkflowAction[];
  };
  onRunFinished?: {
    actions?: WorkflowAction[];
  };
  exit?: {
    requires?: 'human_approve' | { checklist: string[] };
    to?: string;
  };
  transitions?: string[];
  clarifySla?: ClarifySlaConfig;
  repair?: { enabled?: boolean; maxAttempts?: number; agentProfile?: string };
}

export interface ClarifySlaConfig {
  warnAfter?: string | number;
  escalateAfter?: string | number;
  notify?: boolean | { comment?: boolean; message?: string };
}

export interface AgentProfileRouting {
  fallbackAgentProfile?: string;
  rules: AgentProfileRoutingRule[];
}

export interface AgentProfileRoutingRule {
  taskType?: string;
  taskTypes?: string[];
  agentProfile: string;
}

export type WorkflowAction =
  | { type: 'context.prepare'; sources?: string[] }
  | { type: 'decision.check'; areas?: string[]; mode?: 'warn' | 'block' }
  | { type: 'artifact.validate'; required: string[]; acceptance?: string[] }
  | { type: 'artifact.verify'; required?: boolean; acceptance?: string }
  | { type: 'documentation.publish'; artifacts?: string[] }
  | { type: 'comment.mirror' };

export interface JiraAdapterConfig {
  project: string;
  statusMap: Record<string, string>;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  config?: WorkflowConfig;
}

// ---- Conversion helpers ----

function convertStateConfig(raw: z.infer<typeof StateConfigSchema>): StateConfig {
  const result: StateConfig = {};
  if (raw.on_enter) {
    result.onEnter = {};
    if (raw.on_enter.run_workflow !== undefined) result.onEnter.runWorkflow = raw.on_enter.run_workflow;
    if (raw.on_enter.agent_profile !== undefined) result.onEnter.agentProfile = raw.on_enter.agent_profile;
    if (raw.on_enter.agent_profile_routing !== undefined) {
      result.onEnter.agentProfileRouting = {
        fallbackAgentProfile: raw.on_enter.agent_profile_routing.fallback_agent_profile,
        rules: raw.on_enter.agent_profile_routing.rules.map(rule => ({
          taskType: rule.task_type,
          taskTypes: rule.task_types,
          agentProfile: rule.agent_profile,
        })),
      };
    }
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

function convertDslToConfig(raw: z.infer<typeof WorkflowDslSchema>): WorkflowConfig {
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
      verifyTrust: raw.policy_gates.verify_trust,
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
    const actionGroups = [
      ...(state.onEnter?.actions ?? []),
      ...(state.onRunFinished?.actions ?? []),
    ];
    for (const action of actionGroups) {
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
