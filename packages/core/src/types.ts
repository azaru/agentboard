import type pg from 'pg';

export type TaskState = string; // kebab-case logical state id

export interface Organization {
  id: string;
  slug: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectTemplate {
  key: string;
  name: string;
  description: string;
  defaultConfig: import('./config.js').WorkflowConfig;
}

export interface Project {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  templateKey: string | null;
  config: import('./config.js').WorkflowConfig;
  configYaml: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectIntegration {
  id: string;
  projectId: string;
  provider: string;
  name: string;
  config: Record<string, unknown>;
  credentialsRef: string | null;
  hasCredentials: boolean;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type AgentExecutorType = 'remote_worker';

export type AgentProfileCapability =
  | 'clarify'
  | 'implement'
  | 'bugfix'
  | 'feature'
  | 'refactor'
  | 'test'
  | 'documentation'
  | 'review';

export interface AgentProfile {
  id: string;
  projectId: string;
  key: string;
  name: string;
  capability: string;
  capabilities: AgentProfileCapability[];
  executorType: AgentExecutorType;
  executorKey: string;
  executorConfig: Record<string, unknown>;
  promptTemplate: string;
  modelConfig: Record<string, unknown>;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AgentProfileSnapshot {
  id: string | null;
  key: string;
  name: string;
  capability: string;
  capabilities: AgentProfileCapability[];
  executorType: AgentExecutorType;
  executorKey: string;
  executorConfig: Record<string, unknown>;
  promptTemplate: string;
  modelConfig: Record<string, unknown>;
}

export interface RunUsage {
  tokens?: {
    input?: number;
    output?: number;
    total?: number;
  };
  cost?: {
    amount: number;
    currency: string;
  };
  latencyMs?: number;
  source?: string;
}

export interface EnabledProjectIntegration extends ProjectIntegration {
  project: {
    id: string;
    slug: string;
    name: string;
    organizationId: string;
    config: import('./config.js').WorkflowConfig;
  };
}

export interface Task {
  id: string;
  projectId: string;
  key: string;
  title: string;
  description: string;
  state: string;
  metadata: Record<string, unknown>;
  externalProvider: string | null;
  externalId: string | null;
  externalDeletedAt: Date | null;
  claimedBy: string | null;
  leaseExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Run {
  id: string;
  taskId: string;
  /** Joined from tasks table when available (listRuns). */
  task?: { key: string; projectId: string };
  workflow: string;
  dedupKey: string | null;
  status: RunStatus;
  worker: string | null;
  workflowConfig: unknown;
  agentProfileId: string | null;
  agentProfileSnapshot: AgentProfileSnapshot | Record<string, unknown>;
  output: unknown;
  error: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
}

export type RunStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'waiting_on_human' | 'cancelled';

export interface EventRow {
  id: string;
  occurredAt: Date;
  type: string;
  projectId: string | null;
  taskId: string | null;
  runId: string | null;
  actor: string;
  payload: Record<string, unknown>;
}

export interface ContextDoc {
  name: string;
  version: number;
  content: string;
  createdBy: string;
  createdAt: Date;
}

export interface Comment {
  id: string;
  taskId: string;
  author: string;
  body: string;
  externalId: string | null;
  createdAt: Date;
}

export type CommentMirrorJobStatus = 'pending' | 'running' | 'succeeded' | 'failed';

export interface CommentMirrorJob {
  id: string;
  provider: string;
  taskId: string;
  commentId: string | null;
  author: string;
  body: string;
  status: CommentMirrorJobStatus;
  attempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ClaimedCommentMirrorJob extends CommentMirrorJob {
  projectId: string;
  task: Task;
}

export type PrOpenJobStatus = 'pending' | 'running' | 'succeeded' | 'failed';

export interface PrOpenJob {
  id: string;
  provider: string;
  integrationId: string;
  projectId: string;
  taskId: string;
  runId: string | null;
  repository: string;
  headBranch: string;
  headSha: string;
  baseBranch: string;
  title: string;
  body: string;
  status: PrOpenJobStatus;
  attempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  externalPrNumber: number | null;
  externalPrUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type WorkItemTransitionJobStatus = 'pending' | 'running' | 'succeeded' | 'failed';

export interface WorkItemTransitionJob {
  id: string;
  provider: string;
  projectId: string;
  taskId: string;
  fromState: string;
  toState: string;
  requestedBy: string;
  status: WorkItemTransitionJobStatus;
  attempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ClaimedWorkItemTransitionJob extends WorkItemTransitionJob {
  task: Task;
}

export interface DocumentationDocument {
  id: string;
  projectId: string;
  integrationId: string;
  externalId: string;
  spaceKey: string;
  title: string;
  url: string;
  labels: string[];
  versionNumber: number;
  sourceUpdatedAt: Date | null;
  bodyStorage: string;
  bodyMarkdown: string;
  metadata: Record<string, unknown>;
  deletedAt: Date | null;
  publishKey: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DocumentationSearchResult {
  id: string;
  title: string;
  url: string;
  spaceKey: string;
  score: number;
  content: string;
}

export type ContextEvidenceKind =
  | 'documentation'
  | 'decision'
  | 'task'
  | 'repo'
  | 'issue'
  | 'pull_request'
  | 'artifact'
  | 'other';

export interface ContextEvidence {
  sourceKey: string;
  provider: string;
  integrationId?: string;
  kind: ContextEvidenceKind;
  id?: string;
  title: string;
  url?: string;
  content: string;
  score?: number;
  rawScore?: number;
  normalizedScore?: number;
  scoreReasons?: string[];
  metadata?: Record<string, unknown>;
}

export interface VerificationCheck {
  id?: string;
  name: string;
  passed: boolean;
  status?: 'passed' | 'failed' | 'skipped';
  type?: 'command' | 'test' | 'manual';
  repo?: string;
  cwd?: string;
  command?: string;
  scope?: string;
  details?: string;
}

export type VerificationTrustLevel = 'self_reported' | 'attested';

export interface VerificationAttestation {
  type: 'hmac_sha256';
  keyId: string;
  payloadHash: string;
  signature: string;
  verified?: boolean;
}

export interface RunVerificationResult {
  passed: boolean;
  trust?: VerificationTrustLevel;
  attestation?: VerificationAttestation;
  command?: string;
  exitCode?: number;
  timedOut?: boolean;
  stdoutTail?: string;
  stderrTail?: string;
  durationMs?: number;
  checks?: VerificationCheck[];
}

export type DocumentationPublishJobStatus = 'pending' | 'running' | 'succeeded' | 'failed';

export interface DocumentationPublishJob {
  id: string;
  projectId: string;
  integrationId: string;
  runId: string | null;
  taskId: string | null;
  artifactName: string;
  artifactContent: string;
  artifactMimeType: string | null;
  publishKey: string;
  title: string;
  spaceKey: string;
  parentId: string | null;
  labels: string[];
  status: DocumentationPublishJobStatus;
  attempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  confluencePageId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type DesignDecisionStatus = 'proposed' | 'accepted' | 'superseded' | 'deprecated';
export type DesignDecisionType = 'product' | 'architecture' | 'workflow' | 'adapter' | 'security' | 'operations';

export interface DesignDecision {
  id: string;
  projectId: string;
  integrationId: string | null;
  externalId: string | null;
  key: string;
  title: string;
  status: DesignDecisionStatus;
  decisionType: DesignDecisionType;
  areaKeys: string[];
  context: string;
  decision: string;
  consequences: string;
  constraints: string;
  supersedesKey: string | null;
  sourceLinks: string[];
  confluencePublishKey: string | null;
  sourceUrl: string | null;
  sourceVersionNumber: number | null;
  sourceUpdatedAt: Date | null;
  lastSyncedAt: Date | null;
  contentHash: string | null;
  deletedAt: Date | null;
  decidedAt: Date | null;
  lastVerifiedAt: Date | null;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ContextEvidenceCacheEntry {
  id: string;
  projectId: string;
  sourceKey: string;
  subjectType: string;
  subjectId: string;
  provider: string;
  contentHash: string;
  evidence: ContextEvidence[];
  expiresAt: Date;
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export type DocumentationSyncIssueSourceType = 'documentation' | 'decision';
export type DocumentationSyncIssueSeverity = 'warning' | 'error';

export interface DocumentationSyncIssue {
  id: string;
  projectId: string;
  integrationId: string;
  externalId: string;
  sourceType: DocumentationSyncIssueSourceType;
  severity: DocumentationSyncIssueSeverity;
  message: string;
  details: Record<string, unknown>;
  lastSeenAt: Date;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RunContextEvidenceSnapshot {
  id: string;
  projectId: string;
  runId: string;
  taskId: string;
  sourceKeys: string[];
  evidence: ContextEvidence[];
  documentation: Array<{
    id: string;
    title: string;
    url: string;
    spaceKey: string;
    score: number;
    content: string;
  }>;
  metadata: Record<string, unknown>;
  renderedContext: string | null;
  renderedContextHash: string | null;
  renderedContextBytes: number | null;
  renderedContextTokensEstimate: number | null;
  renderedContextRecordedAt: Date | null;
  deliveredContextFiles: DeliveredContextFile[];
  createdAt: Date;
}

export interface DeliveredContextFile {
  path: string;
  content: string;
  hash: string;
  bytes: number;
  tokensEstimate: number;
}

export type WorkflowActionStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';

export interface WorkflowActionRun {
  id: string;
  projectId: string;
  taskId: string | null;
  runId: string | null;
  state: string;
  actionType: string;
  status: WorkflowActionStatus;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  error: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type Db = pg.Pool | pg.PoolClient;
