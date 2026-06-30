export interface ApiError {
  code: string;
  message: string;
}

export interface PendingRun {
  id: string;
  taskId: string;
  task: { key: string; projectId: string };
  workflow: string;
  workflowConfig: unknown;
  agentProfileId?: string | null;
  agentProfileSnapshot?: unknown;
  status: string;
}

export interface RunDetail {
  id: string;
  taskId: string;
  task?: { key: string; projectId: string };
  workflow: string;
  dedupKey?: string | null;
  status: string;
  worker: string | null;
  workflowConfig: unknown;
  agentProfileId?: string | null;
  agentProfileSnapshot?: unknown;
  output?: unknown;
  error: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  createdAt: string;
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

export interface TaskRunSummary {
  id: string;
  workflow: string;
  status: string;
  worker: string | null;
  error: string | null;
  createdAt: string;
}

export interface TaskDetail {
  id?: string;
  key: string;
  title: string;
  state?: string;
  description: string;
  metadata: Record<string, unknown>;
  claimedBy?: string | null;
  createdAt?: string;
  updatedAt?: string;
  runs?: TaskRunSummary[];
}

export interface ProjectTaskDetail extends TaskDetail {
  projectId: string;
}

export interface WorkflowStateDefinition {
  on_enter?: { mode?: string };
  onEnter?: { mode?: string };
}

export interface WorkflowConfigSummary {
  name?: string;
  initialState?: string;
  doneState?: string;
  states: Record<string, WorkflowStateDefinition>;
}

export interface ProjectSummary {
  id: string;
  organizationId?: string;
  slug: string;
  name: string;
  templateKey?: string | null;
  config: WorkflowConfigSummary;
  configYaml?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProjectTemplate {
  key: string;
  name: string;
  description: string;
  defaultConfig: WorkflowConfigSummary;
}

export interface ProjectMetrics {
  windowDays: number;
  generatedAt: string;
  runsTotal: number;
  runsReachedPr: number;
  runToPrRate: number | null; // null when no runs exist in the window; zero is a real measured rate.
  prsTotal: number;
  prsVerifiedGreen: number | null; // null when verify signal is absent; zero is a real measured count.
  verifyPassRate: number | null; // null when verify signal is absent; zero is a real measured rate.
  reopens: number;
  clarifyToPrMedianSeconds: number | null; // null when no completed clarify-to-PR cycle exists in the window.
  waitingOnHumanAge: {
    openCount: number;
    p50Seconds: number | null;
    p95Seconds: number | null;
  };
  usage: ProjectUsageMetrics;
}

export interface ProjectUsageMetrics {
  runsReported: number;
  tokens: {
    input: number | null;
    output: number | null;
    total: number | null;
  };
  cost: {
    amount: number | null;
    currency: string | null;
    mixedCurrency: boolean;
  };
  latencyMs: {
    average: number | null;
  };
  byAgentProfile: ProjectUsageByAgentProfile[];
}

export interface ProjectUsageByAgentProfile {
  agentProfile: string;
  executorKey: string | null;
  runsReported: number;
  tokens: {
    input: number | null;
    output: number | null;
    total: number | null;
  };
  cost: {
    amount: number | null;
    currency: string | null;
    mixedCurrency: boolean;
  };
  latencyMs: {
    average: number | null;
  };
}

export interface ProjectDashboard {
  projectId: string;
  generatedAt: string;
  metrics: ProjectMetrics;
  taskStateCounts: Array<{ state: string; count: number }>;
  openClarifications: ProjectDashboardClarification[];
  recentRuns: Array<{
    id: string;
    taskKey: string;
    workflow: string;
    status: string;
    worker: string | null;
    agentProfile: string | null;
    error: string | null;
    createdAt: string;
    finishedAt: string | null;
  }>;
  verifyFailures: Array<{
    id: string;
    taskId: string | null;
    runId: string | null;
    occurredAt: string;
    actor: string;
    payload: Record<string, unknown>;
  }>;
  outboxIssues: unknown[];
  syncIssues: unknown[];
}

export interface ProjectDashboardClarification {
  projectId: string;
  taskId: string;
  taskKey: string;
  taskTitle: string;
  state: string;
  threadId: string;
  openedRunId: string | null;
  runId: string | null;
  workflow: string | null;
  question: string | null;
  audience: string | null;
  requiredRole: string | null;
  expectedOwner: string;
  openedAt: string;
  ageSeconds: number;
  warnAfterSeconds: number | null;
  escalateAfterSeconds: number | null;
  warnAt: string | null;
  escalateAt: string | null;
  status: string;
  notifyComment: boolean;
  notifyMessage: string | null;
}

export interface ProjectCreateInput {
  name: string;
  slug?: string;
  templateKey?: string;
  integrations?: ProjectIntegrationCreateInput[];
}

export interface ProjectCreateResponse {
  project: ProjectSummary;
  integrations: ProjectIntegration[];
}

export interface AdapterProviderSummary {
  provider: string;
  displayName: string;
  kind: string;
  supportsProjectIntegration: boolean;
  capabilities: string[];
}

export interface ProjectIntegration {
  id: string;
  projectId: string;
  provider: string;
  name: string;
  config: Record<string, unknown>;
  credentialsRef?: string | null;
  hasCredentials: boolean;
  enabled: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProjectIntegrationCreateInput {
  provider: string;
  name?: string;
  config?: Record<string, unknown>;
  credentialsRef?: string;
  credentials?: Record<string, unknown>;
  enabled?: boolean;
  discover?: boolean;
}

export interface ProjectIntegrationDiscoverInput {
  provider: string;
  config?: Record<string, unknown>;
  credentials?: Record<string, unknown> | null;
}

export interface ProjectIntegrationDiscoveryResult {
  provider: string;
  config: Record<string, unknown>;
  warnings: string[];
}

export interface ProjectIntegrationUpdateInput {
  name?: string;
  config?: Record<string, unknown>;
  credentialsRef?: string | null;
  credentials?: Record<string, unknown> | null;
  enabled?: boolean;
}

export interface ListTasksFilter {
  state?: string;
  claimedBy?: string;
}

export interface ClaimNextTaskInput {
  state: string;
  worker: string;
  ttlSeconds: number;
  source?: string;
  metadataFilter?: {
    automation: {
      autoImplement: true;
    };
  };
}

export interface ProjectAdoption {
  windowDays: number;
  generatedAt: string;
  attendedWorkersActive: number;
  attendedTasksClaimed: number;
  attendedTasksCompleted: number;
  attendedVerifyPassed: number;
  attendedVerifyFailed: number;
  attendedVerifyPassRate: number | null;
  memoryDocuments: number | null;
  acceptedDecisions: number | null;
  memoryAccumulating: boolean | null;
  waitingOnHumanOpenCount: number;
  waitingOnHumanAgeP50Seconds: number | null;
  waitingOnHumanAgeP95Seconds: number | null;
}

export interface ProjectAuditEvent {
  id: string;
  occurredAt: string;
  actor: string;
  action: string;
  target: {
    projectId: string | null;
    taskId: string | null;
    runId: string | null;
  };
  result: 'allowed' | 'blocked' | 'succeeded' | 'failed' | 'recorded';
  payload: Record<string, unknown>;
}

export interface ContextDoc {
  name: string;
  version: number;
  content: string;
  createdBy?: string;
  createdAt?: string;
}

export interface ContextResponse {
  docs: ContextDoc[];
}

export interface Comment {
  id?: string;
  taskId?: string;
  author: string;
  body: string;
  externalId: string | null;
  createdAt: string;
}

export type ClarificationThreadStatus = 'open' | 'answered';

export interface ClarificationThread {
  threadId: string;
  status: ClarificationThreadStatus;
  workflow: string | null;
  agentProfileKey: string | null;
  audience: string | null;
  question: string | null;
  askedBy: string | null;
  answeredBy: string | null;
  openedByRunId: string | null;
  closedByRunId: string | null;
  askedCommentId: string | null;
  answeredCommentId: string | null;
  openedAt: string | null;
  answeredAt: string | null;
}

export interface ClarificationThreadProjection {
  taskKey: string;
  openThread: ClarificationThread | null;
  threads: ClarificationThread[];
}

export interface ClarificationThreadAnswerResult {
  comment: Comment | null;
  projection: ClarificationThreadProjection;
}

export interface ContextEvidence {
  sourceKey: string;
  provider: string;
  integrationId?: string;
  kind: 'documentation' | 'decision' | 'task' | 'repo' | 'issue' | 'pull_request' | 'artifact' | 'other';
  id?: string;
  title: string;
  url?: string;
  content: string;
  score?: number;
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

export interface DocumentationEvidence {
  id: string;
  title: string;
  url: string;
  spaceKey: string;
  score: number;
  content: string;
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
  sourceUpdatedAt?: string | null;
  bodyStorage: string;
  bodyMarkdown: string;
  metadata: Record<string, unknown>;
  deletedAt?: string | null;
  publishKey?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DesignDecision {
  id: string;
  projectId: string;
  integrationId?: string | null;
  externalId?: string | null;
  key: string;
  title: string;
  status: 'proposed' | 'accepted' | 'superseded' | 'deprecated';
  decisionType: 'product' | 'architecture' | 'workflow' | 'adapter' | 'security' | 'operations';
  areaKeys: string[];
  context: string;
  decision: string;
  consequences: string;
  constraints: string;
  supersedesKey?: string | null;
  sourceLinks: string[];
  confluencePublishKey?: string | null;
  sourceUrl?: string | null;
  sourceVersionNumber?: number | null;
  sourceUpdatedAt?: string | null;
  lastSyncedAt?: string | null;
  contentHash?: string | null;
  deletedAt?: string | null;
  decidedAt?: string | null;
  lastVerifiedAt?: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentationSyncIssue {
  id: string;
  projectId: string;
  integrationId: string;
  externalId: string;
  sourceType: 'documentation' | 'decision';
  severity: 'warning' | 'error';
  message: string;
  details: Record<string, unknown>;
  lastSeenAt: string;
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RunEvidenceSummary {
  id: string;
  projectId: string;
  runId: string;
  taskId: string;
  sourceKeys: string[];
  evidenceCount: number;
  documentationCount: number;
  metadata: Record<string, unknown>;
  renderedContextHash: string | null;
  renderedContextBytes: number | null;
  renderedContextTokensEstimate: number | null;
  renderedContextRecordedAt: string | null;
  createdAt: string;
}

export interface DeliveredContextFile {
  path: string;
  content: string;
  hash?: string;
  bytes?: number;
  tokensEstimate?: number;
}

export interface RunEvidenceSnapshot {
  id: string;
  projectId: string;
  runId: string;
  taskId: string;
  sourceKeys: string[];
  evidence: ContextEvidence[];
  documentation: DocumentationEvidence[];
  metadata: Record<string, unknown>;
  renderedContext: string | null;
  renderedContextHash: string | null;
  renderedContextBytes: number | null;
  renderedContextTokensEstimate: number | null;
  renderedContextRecordedAt: string | null;
  deliveredContextFiles: DeliveredContextFile[];
  createdAt: string;
}

export interface DeliveredContextPayload {
  worker: string;
  renderedContext: string;
  files?: Array<Pick<DeliveredContextFile, 'path' | 'content'>>;
}

export interface WorkItem {
  run: PendingRun;
  task: ProjectTaskDetail;
  workflowConfig: unknown;
  agentProfileSnapshot: unknown;
  contextDocs: ContextDoc[];
  contextEvidence?: ContextEvidence[];
  documentation?: DocumentationEvidence[];
  comments: Comment[];
  conversation: Comment[];
  previousRuns: TaskRunSummary[];
}

export interface FinishRunPayload {
  worker: string;
  status: 'succeeded' | 'failed' | 'waiting_on_human';
  output?: unknown;
  usage?: RunUsage;
  error?: string;
  artifacts?: Array<{ name: string; content: string; mimeType?: string }>;
  comments?: Array<{ body: string }>;
  head?: { branch: string; sha: string; remoteUrl?: string; baseBranch?: string };
  verification?: RunVerificationResult;
}
