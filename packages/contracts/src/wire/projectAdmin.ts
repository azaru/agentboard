import { z } from 'zod';
import { WorkflowActionSchema } from '../workflow/config.js';

const IsoDateTimeStringSchema = z.string().datetime({ offset: true });
const NonNegativeIntSchema = z.number().int().nonnegative();
const NonNegativeNumberSchema = z.number().nonnegative();
const RatioSchema = z.number().min(0).max(1);
const UnknownRecordSchema = z.record(z.unknown());
const AgentProfileCapabilitySchema = z.enum([
  'clarify',
  'implement',
  'bugfix',
  'feature',
  'refactor',
  'test',
  'documentation',
  'review',
]);

const WorkflowOnEnterSchema = z.object({
  runWorkflow: z.string().optional(),
  agentProfile: z.string().optional(),
  workflowConfig: UnknownRecordSchema.optional(),
  mode: z.literal('queue').optional(),
  workers: z.array(z.enum(['human', 'agent'])).optional(),
  claimTo: z.string().optional(),
  actions: z.array(WorkflowActionSchema).optional(),
}).strict();

const WorkflowOnRunFinishedSchema = z.object({
  actions: z.array(WorkflowActionSchema).optional(),
}).strict();

const WorkflowExitSchema = z.object({
  requires: z.union([
    z.literal('human_approve'),
    z.object({ checklist: z.array(z.string()) }).strict(),
  ]).optional(),
  to: z.string().optional(),
}).strict();

const WorkflowClarifySlaSchema = z.object({
  warnAfter: z.union([
    z.number().positive(),
    z.string().trim().regex(/^\d+\s*(ms|s|m|h|d)$/),
  ]).optional(),
  escalateAfter: z.union([
    z.number().positive(),
    z.string().trim().regex(/^\d+\s*(ms|s|m|h|d)$/),
  ]).optional(),
  notify: z.union([
    z.boolean(),
    z.object({
      comment: z.boolean().optional(),
      message: z.string().trim().min(1).optional(),
    }).strict(),
  ]).optional(),
}).strict();

const WorkflowRepairSchema = z.object({
  enabled: z.boolean().optional(),
  maxAttempts: z.number().int().positive().optional(),
  agentProfile: z.string().optional(),
}).strict();

const WorkflowJiraAdapterConfigSchema = z.object({
  project: z.string(),
  statusMap: z.record(z.string()),
}).strict();

const WorkflowAdaptersSchema = z.object({
  jira: WorkflowJiraAdapterConfigSchema.optional(),
}).strict();

const WorkflowPolicyGatesSchema = z.object({
  requireGreenVerify: z.boolean().optional(),
  requireHumanApproval: z.boolean().optional(),
  targetStates: z.array(z.string()).optional(),
}).strict();

export const WorkflowStateDefinitionSchema = z.object({
  onEnter: WorkflowOnEnterSchema.optional(),
  onRunFinished: WorkflowOnRunFinishedSchema.optional(),
  exit: WorkflowExitSchema.optional(),
  transitions: z.array(z.string()).optional(),
  clarifySla: WorkflowClarifySlaSchema.optional(),
  repair: WorkflowRepairSchema.optional(),
}).strict();

export const WorkflowConfigSummarySchema = z.object({
  name: z.string().optional(),
  initialState: z.string().optional(),
  doneState: z.string().optional(),
  states: z.record(WorkflowStateDefinitionSchema),
  adapters: WorkflowAdaptersSchema.optional(),
  policyGates: WorkflowPolicyGatesSchema.optional(),
}).strict();

export const ProjectSummarySchema = z.object({
  id: z.string(),
  organizationId: z.string().optional(),
  slug: z.string(),
  name: z.string(),
  templateKey: z.string().nullable().optional(),
  config: WorkflowConfigSummarySchema,
  configYaml: z.string().optional(),
  createdAt: IsoDateTimeStringSchema.optional(),
  updatedAt: IsoDateTimeStringSchema.optional(),
}).strict();

export const ProjectTemplateSchema = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string(),
  defaultConfig: WorkflowConfigSummarySchema,
}).strict();

export const AgentProfileSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  key: z.string(),
  name: z.string(),
  capability: AgentProfileCapabilitySchema,
  capabilities: z.array(AgentProfileCapabilitySchema),
  executorKey: z.string(),
  executorConfig: UnknownRecordSchema,
  promptTemplate: z.string(),
  modelConfig: UnknownRecordSchema,
  enabled: z.boolean(),
  createdAt: IsoDateTimeStringSchema.optional(),
  updatedAt: IsoDateTimeStringSchema.optional(),
}).strict();

export const AgentProfileCreateInputSchema = z.object({
  key: z.string({
    required_error: 'agent profile key is required',
    invalid_type_error: 'agent profile key is required',
  }),
  name: z.string({
    required_error: 'agent profile name is required',
    invalid_type_error: 'agent profile name is required',
  }),
  capability: AgentProfileCapabilitySchema,
  capabilities: z.array(AgentProfileCapabilitySchema).optional(),
  executorKey: z.string().optional(),
  executorConfig: UnknownRecordSchema.optional(),
  promptTemplate: z.string().optional(),
  modelConfig: UnknownRecordSchema.optional(),
  enabled: z.boolean().optional(),
}).strict();

export const AgentProfileUpdateInputSchema = AgentProfileCreateInputSchema.partial().strict();

export const ProjectIntegrationSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  provider: z.string(),
  name: z.string(),
  config: UnknownRecordSchema,
  credentialsRef: z.string().nullable().optional(),
  hasCredentials: z.boolean(),
  enabled: z.boolean(),
  createdAt: IsoDateTimeStringSchema.optional(),
  updatedAt: IsoDateTimeStringSchema.optional(),
}).strict();

export const ProjectIntegrationCreateInputSchema = z.object({
  provider: z.string({
    required_error: 'integration provider is required',
    invalid_type_error: 'integration provider is required',
  }),
  name: z.string().optional(),
  config: UnknownRecordSchema.optional(),
  credentialsRef: z.string().optional(),
  credentials: UnknownRecordSchema.optional(),
  enabled: z.boolean().optional(),
}).strict();

export const ProjectIntegrationUpdateInputSchema = z.object({
  name: z.string().optional(),
  config: UnknownRecordSchema.optional(),
  credentialsRef: z.string().nullable().optional(),
  credentials: UnknownRecordSchema.nullable().optional(),
  enabled: z.boolean().optional(),
}).strict();

export const ProjectCreateInputSchema = z.object({
  name: z.string({
    required_error: 'name is required',
    invalid_type_error: 'name is required',
  }),
  slug: z.string().optional(),
  templateKey: z.string().optional(),
  integrations: z.array(ProjectIntegrationCreateInputSchema).optional(),
}).strict();

export const ProjectCreateResponseSchema = z.object({
  project: ProjectSummarySchema,
  integrations: z.array(ProjectIntegrationSchema),
}).strict();

export const AdapterProviderSummarySchema = z.object({
  provider: z.string(),
  displayName: z.string(),
  kind: z.string(),
  supportsProjectIntegration: z.boolean(),
  capabilities: z.array(z.string()),
}).strict();

export const ProjectAuditResultSchema = z.enum([
  'allowed',
  'blocked',
  'succeeded',
  'failed',
  'recorded',
]);

export const ProjectAuditQuerySchema = z.object({
  actor: z.string().optional(),
  type: z.string().optional(),
  since: IsoDateTimeStringSchema.optional(),
  until: IsoDateTimeStringSchema.optional(),
  limit: z.coerce.number().int().positive().optional(),
}).strict();

export const ProjectAuditEventSchema = z.object({
  id: z.string(),
  occurredAt: IsoDateTimeStringSchema,
  actor: z.string(),
  action: z.string(),
  target: z.object({
    projectId: z.string().nullable(),
    taskId: z.string().nullable(),
    runId: z.string().nullable(),
  }).strict(),
  result: ProjectAuditResultSchema,
  payload: UnknownRecordSchema,
}).strict();

export type WorkflowStateDefinition = z.infer<typeof WorkflowStateDefinitionSchema>;
export type WorkflowConfigSummary = z.infer<typeof WorkflowConfigSummarySchema>;
export type AgentProfileCapability = z.infer<typeof AgentProfileCapabilitySchema>;
export type AgentProfile = z.infer<typeof AgentProfileSchema>;
export type AgentProfileCreateInput = z.infer<typeof AgentProfileCreateInputSchema>;
export type AgentProfileUpdateInput = z.infer<typeof AgentProfileUpdateInputSchema>;
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;
export type ProjectTemplate = z.infer<typeof ProjectTemplateSchema>;
export type ProjectIntegration = z.infer<typeof ProjectIntegrationSchema>;
export type ProjectIntegrationCreateInput = z.infer<typeof ProjectIntegrationCreateInputSchema>;
export type ProjectIntegrationUpdateInput = z.infer<typeof ProjectIntegrationUpdateInputSchema>;
export type ProjectCreateInput = z.infer<typeof ProjectCreateInputSchema>;
export type ProjectCreateResponse = z.infer<typeof ProjectCreateResponseSchema>;
export type AdapterProviderSummary = z.infer<typeof AdapterProviderSummarySchema>;
export type ProjectAuditResult = z.infer<typeof ProjectAuditResultSchema>;
export type ProjectAuditQuery = z.infer<typeof ProjectAuditQuerySchema>;
export type ProjectAuditEvent = z.infer<typeof ProjectAuditEventSchema>;
