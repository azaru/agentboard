import type { AuthInfo } from './auth.js';
import type {
  AgentJobClaimInput,
  AgentJobClaimResponse,
  AgentJobCompleteInput,
  AgentJobCompleteResponse,
  AgentJobFailInput,
  AgentJobFailResponse,
  AgentJobHeartbeatInput,
  AgentJobHeartbeatResponse,
  AnswerCollaborativeEditInput,
  ApproveCollaborativeEditInput,
  CollaborativeEditApprovalResult,
  CollaborativeEditSessionDetail,
  CollaborativeEditSessionPublic,
  CollaborativeEditSessionStatus,
  CollaborativeEditStageKind,
  CreateCollaborativeEditSessionInput,
  CreateExecutionSessionInput,
  ExecutionSession,
  RepositoryMapping,
  RepositoryMappingInput,
  RunnerHeartbeatInput,
  RunnerPairingCreateInput,
  RunnerPairingCreated,
  RunnerPairingExchangeInput,
  RunnerPairingExchangeResult,
  RunnerRegistration,
} from '@agentboard/contracts';

export interface ProductResetActor {
  readonly id: string;
  readonly name: string;
  readonly role: string;
}

export interface CollaborativeEditSessionListFilter {
  readonly jiraIssueId?: string;
  readonly jiraIssueKey?: string;
  readonly stage?: CollaborativeEditStageKind;
  readonly status?: CollaborativeEditSessionStatus;
}

export interface ProductResetHttpService {
  createCollaborativeEditSession(input: {
    projectId: string;
    actor: ProductResetActor;
    input: CreateCollaborativeEditSessionInput;
  }): Promise<CollaborativeEditSessionPublic>;
  listCollaborativeEditSessions(input: {
    projectId: string;
    filter: CollaborativeEditSessionListFilter;
  }): Promise<CollaborativeEditSessionPublic[]>;
  getCollaborativeEditSession(input: {
    projectId: string;
    sessionId: string;
  }): Promise<CollaborativeEditSessionPublic>;
  getCollaborativeEditWorkspace(input: {
    projectId: string;
    sessionId: string;
  }): Promise<CollaborativeEditSessionDetail>;
  answerCollaborativeEditQuestion(input: {
    projectId: string;
    sessionId: string;
    actor: ProductResetActor;
    input: AnswerCollaborativeEditInput;
  }): Promise<CollaborativeEditSessionDetail>;
  approveCollaborativeEdit(input: {
    projectId: string;
    sessionId: string;
    actor: ProductResetActor;
    input: ApproveCollaborativeEditInput;
  }): Promise<CollaborativeEditApprovalResult>;

  createRunnerPairing(input: {
    projectId: string;
    actor: ProductResetActor;
    input: RunnerPairingCreateInput;
  }): Promise<RunnerPairingCreated>;
  exchangeRunnerPairing(input: {
    input: RunnerPairingExchangeInput;
  }): Promise<RunnerPairingExchangeResult>;
  listRunners(input: { projectId: string }): Promise<RunnerRegistration[]>;
  heartbeatRunner(input: {
    projectId: string;
    runnerId: string;
    apiKeyId: string;
    capabilities: readonly string[];
    input: RunnerHeartbeatInput;
  }): Promise<RunnerRegistration>;

  registerRepository(input: {
    projectId: string;
    actor: ProductResetActor;
    input: RepositoryMappingInput;
  }): Promise<RepositoryMapping>;
  listRepositories(input: {
    projectId: string;
    enabledOnly?: boolean;
  }): Promise<RepositoryMapping[]>;

  claimAgentJob(input: {
    projectId: string;
    apiKeyId: string;
    capabilities: readonly string[];
    input: AgentJobClaimInput;
  }): Promise<AgentJobClaimResponse | null>;
  heartbeatAgentJob(input: {
    projectId: string;
    jobId: string;
    apiKeyId: string;
    capabilities: readonly string[];
    input: AgentJobHeartbeatInput;
  }): Promise<AgentJobHeartbeatResponse>;
  completeAgentJob(input: {
    projectId: string;
    jobId: string;
    apiKeyId: string;
    capabilities: readonly string[];
    input: AgentJobCompleteInput;
  }): Promise<AgentJobCompleteResponse>;
  failAgentJob(input: {
    projectId: string;
    jobId: string;
    apiKeyId: string;
    capabilities: readonly string[];
    input: AgentJobFailInput;
  }): Promise<AgentJobFailResponse>;

  createExecutionSession(input: {
    projectId: string;
    actor: ProductResetActor;
    input: CreateExecutionSessionInput;
  }): Promise<ExecutionSession>;
  listExecutionSessions(input: { projectId: string }): Promise<ExecutionSession[]>;
  getExecutionSession(input: {
    projectId: string;
    sessionId: string;
  }): Promise<ExecutionSession>;
}

export type ProductResetErrorCode =
  | 'not_found'
  | 'forbidden'
  | 'conflict'
  | 'stale_fence'
  | 'jira_revision_conflict';

export class ProductResetHttpError extends Error {
  constructor(
    readonly code: ProductResetErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ProductResetHttpError';
  }
}

export function productResetActor(identity: AuthInfo): ProductResetActor {
  return { id: identity.id, name: identity.name, role: identity.role };
}
