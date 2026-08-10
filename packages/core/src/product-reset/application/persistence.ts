import type {
  AgentJob,
  AgentJobLease,
  AgentJobResult,
  ConversationTurn as ContractConversationTurn,
  JiraIssueIdentity,
  JiraIssueRevision,
  JiraIssueSnapshot,
  RepositoryMapping,
  RepositoryMappingInput,
  RepositoryIdentity,
  RunnerCapability,
  RunnerPairingExchangeInput,
  RunnerRegistration,
} from '@agentboard/contracts';
import type {
  CollaborativeEditUnitOfWork,
} from './ports.js';

/** The relational projection used to build the public collaborative-edit view. */
export interface CollaborativeEditSessionReadRow {
  id: string;
  project_id: string;
  jira_work_item_id: string;
  stage: 'business_refinement' | 'technical_resolution';
  status: 'queued' | 'agent_working' | 'needs_human' | 'draft_ready' | 'publishing' | 'completed' | 'failed';
  base_jira_revision: string;
  base_jira_hash: string;
  current_jira_revision: string;
  current_jira_hash: string;
  proposed_patch: unknown | null;
  proposal_id: string | null;
  proposed_against_jira_revision: string | null;
  proposed_against_jira_hash: string | null;
  proposed_rationale: string | null;
  proposed_evidence: unknown;
  proposal_created_at: Date | null;
  active_question_id: string | null;
  last_publish_error: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface JiraIssueReadRow {
  site_url: string;
  project_key: string;
  external_key: string;
  external_id: string;
  integration_id: string;
}

export interface ExecutionSessionReadRow {
  id: string;
  project_id: string;
  jira_work_item_id: string;
  stage: 'implementation';
  status: 'queued' | 'running' | 'verifying' | 'completed' | 'failed';
  base_jira_revision: string;
  base_jira_hash: string;
  current_jira_revision: string;
  current_jira_hash: string;
  created_at: Date;
  updated_at: Date;
}

export interface AuthenticatedRunner {
  registration: RunnerRegistration;
  apiKeyId: string;
  capabilities: readonly RunnerCapability[];
}

export interface ProductResetPersistence {
  readonly collaborativeEdits: CollaborativeEditUnitOfWork;

  assertProject(projectId: string): Promise<boolean>;
  getAuthenticatedRunner(input: {
    projectId: string;
    apiKeyId: string;
    runnerId?: string;
  }): Promise<AuthenticatedRunner | null>;
  getAgentJob(input: { projectId: string; jobId: string }): Promise<AgentJob | null>;
  heartbeatAgentJob(input: {
    projectId: string;
    jobId: string;
    lease: AgentJobLease;
    extendBySeconds: number;
  }): Promise<AgentJobLease | null>;
  markAgentJobFailed(input: {
    projectId: string;
    jobId: string;
    lease: AgentJobLease;
    error: string;
    retryable: boolean;
  }): Promise<AgentJob | null>;

  createPairing(input: {
    projectId: string;
    createdBy: string;
    name: string;
    expiresAt: Date;
  }): Promise<{ pairingId: string; pairingCode: string; expiresAt: string }>;
  exchangePairing(input: RunnerPairingExchangeInput): Promise<{
    runner: RunnerRegistration;
    runnerToken: string;
  }>;
  listRunners(projectId: string): Promise<RunnerRegistration[]>;
  heartbeatRunner(input: {
    projectId: string;
    runnerId: string;
    capabilities?: readonly RunnerCapability[];
  }): Promise<RunnerRegistration | null>;

  upsertRepository(input: {
    projectId: string;
    integrationId: string;
    input: RepositoryMappingInput;
    canonicalRepository: RepositoryIdentity;
  }): Promise<RepositoryMapping>;
  listRepositories(input: {
    projectId: string;
    enabledOnly?: boolean;
  }): Promise<RepositoryMapping[]>;

  getSessionRow(projectId: string, sessionId: string): Promise<CollaborativeEditSessionReadRow | null>;
  listSessionRows(projectId: string, filter: {
    jiraIssueId?: string;
    jiraIssueKey?: string;
    stage?: string;
    status?: string;
  }): Promise<CollaborativeEditSessionReadRow[]>;
  getOpenJobId(projectId: string, sessionId: string): Promise<string | null>;
  getConversation(projectId: string, sessionId: string): Promise<ContractConversationTurn[]>;
  getSessionIssue(projectId: string, workItemId: string): Promise<JiraIssueReadRow | null>;

  createExecution(input: {
    projectId: string;
    integrationId: string;
    snapshot: JiraIssueSnapshot;
    createdBy: string;
    idempotencyKey: string;
  }): Promise<{ session: { id: string }; job: AgentJob }>;
  claimExecutionJob(input: {
    projectId: string;
    ownerId: string;
    leaseSeconds: number;
  }): Promise<{ job: AgentJob; lease: AgentJobLease } | null>;
  completeExecutionJob(input: {
    projectId: string;
    jobId: string;
    lease: AgentJobLease;
    result: AgentJobResult;
  }): Promise<AgentJob | null>;
  failExecutionContextJob(input: {
    projectId: string;
    jobId: string;
    lease: AgentJobLease;
    error: string;
  }): Promise<void>;
  failJob(input: {
    projectId: string;
    jobId: string;
    lease: AgentJobLease;
    error: string;
    retryable: boolean;
  }): Promise<AgentJob | null>;
  getExecution(projectId: string, sessionId: string): Promise<ExecutionSessionReadRow | null>;
  listExecutions(projectId: string): Promise<ExecutionSessionReadRow[]>;
}
