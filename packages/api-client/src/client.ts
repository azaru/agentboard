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
  CreateCollaborativeEditSessionInput,
  CreateExecutionSessionInput,
  ExecutionSession,
  ProjectCreateInput,
  ProjectCreateResponse,
  ProjectIntegration,
  ProjectIntegrationCreateInput,
  ProjectIntegrationUpdateInput,
  ProjectSummary,
  RepositoryMapping,
  RepositoryMappingInput,
  RunnerHeartbeatInput,
  RunnerPairingCreateInput,
  RunnerPairingCreated,
  RunnerPairingExchangeInput,
  RunnerPairingExchangeResult,
  RunnerRegistration,
} from '@agentboard/contracts';
import { AgentBoardApiTransport } from './http.js';
import { ProjectIntegrationResource } from './resources/integrations.js';
import {
  AgentJobResource,
  CollaborativeEditResource,
  ExecutionResource,
  ProjectRepositoryResource,
  RunnerResource,
  type CollaborativeEditSessionListFilter,
  type ProjectRepositoryListFilter,
} from './resources/productReset.js';
import { ProjectResource } from './resources/projects.js';

export { AgentBoardApiError, type ApiResponse } from './http.js';

/**
 * Typed control-plane client for projects, provider connections and the two
 * Product Reset primitives. It intentionally has no task/run/CLI surface.
 */
export class AgentBoardApiClient extends AgentBoardApiTransport {
  private readonly integrations = new ProjectIntegrationResource(this);
  private readonly projects = new ProjectResource(this);
  private readonly collaborativeEdits = new CollaborativeEditResource(this);
  private readonly runners = new RunnerResource(this);
  private readonly repositories = new ProjectRepositoryResource(this);
  private readonly agentJobs = new AgentJobResource(this);
  private readonly executions = new ExecutionResource(this);

  async listProjects(): Promise<ProjectSummary[]> {
    return this.projects.listProjects();
  }

  async createProject(input: ProjectCreateInput): Promise<ProjectCreateResponse> {
    return this.projects.createProject(input);
  }

  async getProject(projectIdOrSlug: string): Promise<ProjectSummary> {
    return this.projects.getProject(projectIdOrSlug);
  }

  async listProjectIntegrations(projectIdOrSlug: string): Promise<ProjectIntegration[]> {
    return this.integrations.listProjectIntegrations(projectIdOrSlug);
  }

  async createProjectIntegration(
    projectIdOrSlug: string,
    input: ProjectIntegrationCreateInput,
  ): Promise<ProjectIntegration> {
    return this.integrations.createProjectIntegration(projectIdOrSlug, input);
  }

  async updateProjectIntegration(
    projectIdOrSlug: string,
    integrationId: string,
    input: ProjectIntegrationUpdateInput,
  ): Promise<ProjectIntegration> {
    return this.integrations.updateProjectIntegration(projectIdOrSlug, integrationId, input);
  }

  async createCollaborativeEditSession(
    projectId: string,
    input: CreateCollaborativeEditSessionInput,
  ): Promise<CollaborativeEditSessionPublic> {
    return this.collaborativeEdits.create(projectId, input);
  }

  async listCollaborativeEditSessions(
    projectId: string,
    filter: CollaborativeEditSessionListFilter = {},
  ): Promise<CollaborativeEditSessionPublic[]> {
    return this.collaborativeEdits.list(projectId, filter);
  }

  async getCollaborativeEditSession(
    projectId: string,
    sessionId: string,
  ): Promise<CollaborativeEditSessionPublic> {
    return this.collaborativeEdits.get(projectId, sessionId);
  }

  async getCollaborativeEditWorkspace(
    projectId: string,
    sessionId: string,
  ): Promise<CollaborativeEditSessionDetail> {
    return this.collaborativeEdits.getWorkspace(projectId, sessionId);
  }

  async answerCollaborativeEditQuestion(
    projectId: string,
    sessionId: string,
    input: AnswerCollaborativeEditInput,
  ): Promise<CollaborativeEditSessionDetail> {
    return this.collaborativeEdits.answer(projectId, sessionId, input);
  }

  async approveCollaborativeEdit(
    projectId: string,
    sessionId: string,
    input: ApproveCollaborativeEditInput,
  ): Promise<CollaborativeEditApprovalResult> {
    return this.collaborativeEdits.approve(projectId, sessionId, input);
  }

  async createRunnerPairing(
    projectId: string,
    input: RunnerPairingCreateInput,
  ): Promise<RunnerPairingCreated> {
    return this.runners.createPairing(projectId, input);
  }

  async exchangeRunnerPairing(
    input: RunnerPairingExchangeInput,
  ): Promise<RunnerPairingExchangeResult> {
    return this.runners.exchangePairing(input);
  }

  async listRunners(projectId: string): Promise<RunnerRegistration[]> {
    return this.runners.list(projectId);
  }

  async heartbeatRunner(
    projectId: string,
    runnerId: string,
    input: RunnerHeartbeatInput = {},
  ): Promise<RunnerRegistration> {
    return this.runners.heartbeat(projectId, runnerId, input);
  }

  async registerProjectRepository(
    projectId: string,
    input: RepositoryMappingInput,
  ): Promise<RepositoryMapping> {
    return this.repositories.register(projectId, input);
  }

  async listProjectRepositories(
    projectId: string,
    filter: ProjectRepositoryListFilter = {},
  ): Promise<RepositoryMapping[]> {
    return this.repositories.list(projectId, filter);
  }

  async createExecutionSession(
    projectId: string,
    input: CreateExecutionSessionInput,
  ): Promise<ExecutionSession> {
    return this.executions.create(projectId, input);
  }

  async listExecutionSessions(projectId: string): Promise<ExecutionSession[]> {
    return this.executions.list(projectId);
  }

  async getExecutionSession(projectId: string, sessionId: string): Promise<ExecutionSession> {
    return this.executions.get(projectId, sessionId);
  }

  async claimAgentJob(
    projectId: string,
    input: AgentJobClaimInput,
  ): Promise<AgentJobClaimResponse | null> {
    return this.agentJobs.claim(projectId, input);
  }

  async heartbeatAgentJob(
    projectId: string,
    jobId: string,
    input: AgentJobHeartbeatInput,
  ): Promise<AgentJobHeartbeatResponse> {
    return this.agentJobs.heartbeat(projectId, jobId, input);
  }

  async completeAgentJob(
    projectId: string,
    jobId: string,
    input: AgentJobCompleteInput,
  ): Promise<AgentJobCompleteResponse> {
    return this.agentJobs.complete(projectId, jobId, input);
  }

  async failAgentJob(
    projectId: string,
    jobId: string,
    input: AgentJobFailInput,
  ): Promise<AgentJobFailResponse> {
    return this.agentJobs.fail(projectId, jobId, input);
  }
}

export { AgentBoardApiClient as ApiClient };
