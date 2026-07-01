import { z } from 'zod';

export const WorkflowConfigMetadataSchema = z.record(z.unknown());

export const ClarifySlaDurationSchema = z.union([
  z.number().positive(),
  z.string().trim().regex(/^\d+\s*(ms|s|m|h|d)$/),
]);

export const ClarifySlaNotifySchema = z.union([
  z.boolean(),
  z.object({
    comment: z.boolean().optional(),
    message: z.string().trim().min(1).optional(),
  }).strict(),
]);

export const ClarifySlaSchema = z.object({
  warn_after: ClarifySlaDurationSchema.optional(),
  escalate_after: ClarifySlaDurationSchema.optional(),
  notify: ClarifySlaNotifySchema.optional(),
}).strict().refine(value => value.warn_after !== undefined || value.escalate_after !== undefined, {
  message: 'clarify_sla requires warn_after or escalate_after',
});

export const WorkflowActionSchema = z.discriminatedUnion('type', [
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
]);

export const OnEnterSchema = z.object({
  run_workflow: z.string().optional(),
  agent_profile: z.string().optional(),
  workflow_config: WorkflowConfigMetadataSchema.optional(),
  mode: z.literal('queue').optional(),
  workers: z.array(z.enum(['human', 'agent'])).optional(),
  claim_to: z.string().optional(),
  actions: z.array(WorkflowActionSchema).optional(),
}).strict();

export const OnRunFinishedSchema = z.object({
  actions: z.array(WorkflowActionSchema).optional(),
}).strict();

export const ExitSchema = z.object({
  requires: z.union([
    z.literal('human_approve'),
    z.object({ checklist: z.array(z.string()) }).strict(),
  ]).optional(),
  to: z.string().optional(),
}).strict();

export const StateConfigSchema = z.object({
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

export const JiraAdapterConfigSchema = z.object({
  project: z.string(),
  status_map: z.record(z.string()),
}).strict();

export const AdaptersSchema = z.object({
  jira: JiraAdapterConfigSchema.optional(),
}).strict();

export const PolicyGatesSchema = z.object({
  require_green_verify: z.boolean().optional(),
  require_human_approval: z.boolean().optional(),
  target_states: z.array(z.string()).optional(),
}).strict();

export const WorkflowDslSchema = z.object({
  name: z.string(),
  initial_state: z.string(),
  done_state: z.string(),
  states: z.record(StateConfigSchema),
  adapters: AdaptersSchema.optional(),
  policy_gates: PolicyGatesSchema.optional(),
}).strict();

export type RawWorkflowDsl = z.infer<typeof WorkflowDslSchema>;
export type RawStateConfig = z.infer<typeof StateConfigSchema>;
export type RawWorkflowAction = z.infer<typeof WorkflowActionSchema>;

export interface WorkflowConfig {
  name: string;
  initialState: string;
  doneState: string;
  states: Record<string, StateConfig>;
  adapters?: { jira?: JiraAdapterConfig };
  policyGates?: {
    requireGreenVerify?: boolean;
    requireHumanApproval?: boolean;
    targetStates?: string[];
  };
}

export interface StateConfig {
  onEnter?: {
    runWorkflow?: string;
    agentProfile?: string;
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

export type WorkflowAction =
  | { type: 'context.prepare'; sources?: string[] }
  | { type: 'decision.check'; areas?: string[]; mode?: 'warn' | 'block' }
  | { type: 'artifact.validate'; required: string[]; acceptance?: string[] };

export interface JiraAdapterConfig {
  project: string;
  statusMap: Record<string, string>;
}
