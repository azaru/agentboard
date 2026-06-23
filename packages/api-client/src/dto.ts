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
  createdAt: string;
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
  createdAt: string;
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
  error?: string;
  artifacts?: Array<{ name: string; content: string; mimeType?: string }>;
  comments?: Array<{ body: string }>;
}
