import type {
  AgentProfile,
  AgentProfileCreateInput,
  AgentProfileUpdateInput,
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
  ClaimNextTaskInput,
  CollaborativeEditApprovalResult,
  CollaborativeEditSessionDetail,
  CollaborativeEditSessionPublic,
  CreateCollaborativeEditSessionInput,
  CreateExecutionSessionInput,
  ExecutionSession,
  ClarificationThreadAnswerResult,
  ClarificationThreadProjection,
  Comment,
  ContextDoc,
  ContextResponse,
  DesignDecision,
  DesignDecisionCreateInput,
  DocumentationDocument,
  DocumentationSearchResult,
  DocumentationSyncIssue,
  DeliveredContextPayload,
  FinishRunPayload,
  ListTasksFilter,
  OutboxIssue,
  PendingRun,
  AdapterProviderSummary,
  ProjectAuditEvent,
  ProjectCreateInput,
  ProjectCreateResponse,
  ProjectDashboard,
  ProjectOutboxIssueRetryInput,
  ProjectTaskCreateInput,
  ProjectIntegration,
  ProjectIntegrationCatalogInput,
  ProjectIntegrationCatalogResult,
  ProjectIntegrationCreateInput,
  ProjectIntegrationDiscoverInput,
  ProjectIntegrationDiscoveryResult,
  ProjectIntegrationUpdateInput,
  ProjectTaskDetail,
  ProjectSummary,
  ProjectTemplate,
  RepositoryMapping,
  RepositoryMappingInput,
  RunnerHeartbeatInput,
  RunnerPairingCreateInput,
  RunnerPairingCreated,
  RunnerPairingExchangeInput,
  RunnerPairingExchangeResult,
  RunnerRegistration,
  RunEvidenceSnapshot,
  RunEvidenceSummary,
  RunDetail,
  RunVerificationResult,
  TaskCompleteInput,
  TaskMetadata,
  TaskRunCreateInput,
  WorkItem,
} from '@agentboard/contracts';
import { AgentBoardApiTransport } from './http.js';
import { ProjectAgentProfileResource } from './resources/agentProfiles.js';
import { ProjectIntegrationResource } from './resources/integrations.js';
import { ProjectMemoryResource } from './resources/memory.js';
import { ProjectResource } from './resources/projects.js';
import { RunResource } from './resources/runs.js';
import { ProjectTaskResource } from './resources/tasks.js';
import {
  AgentJobResource,
  CollaborativeEditResource,
  ExecutionResource,
  ProjectRepositoryResource,
  RunnerResource,
  type CollaborativeEditSessionListFilter,
  type ProjectRepositoryListFilter,
} from './resources/productReset.js';
export { AgentBoardApiError, type ApiResponse } from './http.js';

export class AgentBoardApiClient extends AgentBoardApiTransport {
  private readonly agentProfiles = new ProjectAgentProfileResource(this);
  private readonly integrations = new ProjectIntegrationResource(this);
  private readonly memory = new ProjectMemoryResource(this);
  private readonly projects = new ProjectResource(this);
  private readonly runs = new RunResource(this);
  private readonly tasks = new ProjectTaskResource(this);
  private readonly collaborativeEdits = new CollaborativeEditResource(this);
  private readonly runners = new RunnerResource(this);
  private readonly repositories = new ProjectRepositoryResource(this);
  private readonly agentJobs = new AgentJobResource(this);
  private readonly executions = new ExecutionResource(this);

  async listPendingRuns(): Promise<PendingRun[]> {
    return this.runs.listPendingRuns();
  }

  async startRun(runId: string, worker: string): Promise<{ started: boolean }> {
    return this.runs.startRun(runId, worker);
  }

  async listProjectTemplates(): Promise<ProjectTemplate[]> {
    return this.projects.listProjectTemplates();
  }

  async listAdapterProviders(): Promise<AdapterProviderSummary[]> {
    return this.projects.listAdapterProviders();
  }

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

  async discoverProjectIntegrationSettings(
    projectIdOrSlug: string,
    input: ProjectIntegrationDiscoverInput,
  ): Promise<ProjectIntegrationDiscoveryResult> {
    return this.integrations.discoverProjectIntegrationSettings(projectIdOrSlug, input);
  }

  async listProjectIntegrationCatalog(
    projectIdOrSlug: string,
    input: ProjectIntegrationCatalogInput,
  ): Promise<ProjectIntegrationCatalogResult> {
    return this.integrations.listProjectIntegrationCatalog(projectIdOrSlug, input);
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

  async listProjectTasks(
    projectIdOrSlug: string,
    filter: ListTasksFilter = {},
  ): Promise<ProjectTaskDetail[]> {
    return this.tasks.listProjectTasks(projectIdOrSlug, filter);
  }

  async createProjectTask(
    projectIdOrSlug: string,
    input: ProjectTaskCreateInput,
  ): Promise<ProjectTaskDetail> {
    return this.tasks.createProjectTask(projectIdOrSlug, input);
  }

  async getProjectDashboard(
    projectIdOrSlug: string,
    input: { windowDays?: number } = {},
  ): Promise<ProjectDashboard> {
    return this.projects.getProjectDashboard(projectIdOrSlug, input);
  }

  async getProjectAudit(
    projectIdOrSlug: string,
    input: { actor?: string; type?: string; since?: string; until?: string; limit?: number } = {},
  ): Promise<ProjectAuditEvent[]> {
    return this.projects.getProjectAudit(projectIdOrSlug, input);
  }

  async listProjectAgentProfiles(projectIdOrSlug: string): Promise<AgentProfile[]> {
    return this.agentProfiles.listProjectAgentProfiles(projectIdOrSlug);
  }

  async createProjectAgentProfile(
    projectIdOrSlug: string,
    input: AgentProfileCreateInput,
  ): Promise<AgentProfile> {
    return this.agentProfiles.createProjectAgentProfile(projectIdOrSlug, input);
  }

  async updateProjectAgentProfile(
    projectIdOrSlug: string,
    profileId: string,
    input: AgentProfileUpdateInput,
  ): Promise<AgentProfile> {
    return this.agentProfiles.updateProjectAgentProfile(projectIdOrSlug, profileId, input);
  }

  async claimNextProjectTask(
    projectIdOrSlug: string,
    input: ClaimNextTaskInput,
  ): Promise<ProjectTaskDetail | null> {
    return this.tasks.claimNextProjectTask(projectIdOrSlug, input);
  }

  async getProjectTask(projectIdOrSlug: string, taskKey: string): Promise<ProjectTaskDetail> {
    return this.tasks.getProjectTask(projectIdOrSlug, taskKey);
  }

  async updateProjectTaskMetadata(
    projectIdOrSlug: string,
    taskKey: string,
    metadata: TaskMetadata,
  ): Promise<ProjectTaskDetail> {
    return this.tasks.updateProjectTaskMetadata(projectIdOrSlug, taskKey, metadata);
  }

  async getProjectTaskContext(
    projectIdOrSlug: string,
    taskKey: string,
  ): Promise<ContextResponse> {
    return this.tasks.getProjectTaskContext(projectIdOrSlug, taskKey);
  }

  async getProjectTaskClarification(
    projectIdOrSlug: string,
    taskKey: string,
  ): Promise<ClarificationThreadProjection> {
    return this.tasks.getProjectTaskClarification(projectIdOrSlug, taskKey);
  }

  async answerProjectTaskClarification(
    projectIdOrSlug: string,
    taskKey: string,
    threadId: string,
    bodyText: string,
    externalId?: string,
  ): Promise<ClarificationThreadAnswerResult> {
    return this.tasks.answerProjectTaskClarification(
      projectIdOrSlug,
      taskKey,
      threadId,
      bodyText,
      externalId,
    );
  }

  async attachProjectTaskContext(
    projectIdOrSlug: string,
    taskKey: string,
    input: { name: string; content: string; createdBy: string },
  ): Promise<ContextDoc> {
    return this.tasks.attachProjectTaskContext(projectIdOrSlug, taskKey, input);
  }

  async moveProjectTask(
    projectIdOrSlug: string,
    taskKey: string,
    to: string,
  ): Promise<ProjectTaskDetail> {
    return this.tasks.moveProjectTask(projectIdOrSlug, taskKey, to);
  }

  async checkProjectTaskChecklistItem(
    projectIdOrSlug: string,
    taskKey: string,
    item: string,
  ): Promise<void> {
    return this.tasks.checkProjectTaskChecklistItem(projectIdOrSlug, taskKey, item);
  }

  async claimProjectTask(
    projectIdOrSlug: string,
    taskKey: string,
    worker: string,
    ttlSeconds: number,
    source?: string,
  ): Promise<ProjectTaskDetail> {
    return this.tasks.claimProjectTask(projectIdOrSlug, taskKey, worker, ttlSeconds, source);
  }

  async completeProjectTask(
    projectIdOrSlug: string,
    taskKey: string,
    input: TaskCompleteInput = {},
  ): Promise<ProjectTaskDetail> {
    return this.tasks.completeProjectTask(projectIdOrSlug, taskKey, input);
  }

  async createProjectTaskRun(
    projectIdOrSlug: string,
    taskKey: string,
    input: TaskRunCreateInput,
  ): Promise<RunDetail> {
    return this.tasks.createProjectTaskRun(projectIdOrSlug, taskKey, input);
  }

  async reportTaskVerification(
    projectIdOrSlug: string,
    taskKey: string,
    payload: { verification: RunVerificationResult; reportedBy: string; branch?: string },
  ): Promise<void> {
    return this.tasks.reportTaskVerification(projectIdOrSlug, taskKey, payload);
  }

  async searchProjectDocumentation(
    projectIdOrSlug: string,
    input: { query?: string; limit?: number } = {},
  ): Promise<DocumentationSearchResult[]> {
    return this.memory.searchProjectDocumentation(projectIdOrSlug, input);
  }

  async getProjectDocumentation(
    projectIdOrSlug: string,
    documentId: string,
  ): Promise<DocumentationDocument> {
    return this.memory.getProjectDocumentation(projectIdOrSlug, documentId);
  }

  async listProjectDesignDecisions(
    projectIdOrSlug: string,
    input: { query?: string; area?: string; status?: DesignDecision['status']; limit?: number } = {},
  ): Promise<DesignDecision[]> {
    return this.memory.listProjectDesignDecisions(projectIdOrSlug, input);
  }

  async getProjectDesignDecision(projectIdOrSlug: string, key: string): Promise<DesignDecision> {
    return this.memory.getProjectDesignDecision(projectIdOrSlug, key);
  }

  async createProjectDesignDecision(projectIdOrSlug: string, input: DesignDecisionCreateInput): Promise<DesignDecision> {
    return this.memory.createProjectDesignDecision(projectIdOrSlug, input);
  }

  async publishProjectDesignDecision(
    projectIdOrSlug: string,
    key: string,
  ): Promise<DesignDecision> {
    return this.memory.publishProjectDesignDecision(projectIdOrSlug, key);
  }

  async listProjectMemorySyncIssues(
    projectIdOrSlug: string,
    input: { includeResolved?: boolean; limit?: number } = {},
  ): Promise<DocumentationSyncIssue[]> {
    return this.memory.listProjectMemorySyncIssues(projectIdOrSlug, input);
  }

  async listProjectOutboxIssues(
    projectIdOrSlug: string,
    input: { limit?: number } = {},
  ): Promise<OutboxIssue[]> {
    return this.memory.listProjectOutboxIssues(projectIdOrSlug, input);
  }

  async retryProjectOutboxIssue(
    projectIdOrSlug: string,
    jobId: string,
    input: ProjectOutboxIssueRetryInput,
  ): Promise<OutboxIssue> {
    return this.memory.retryProjectOutboxIssue(projectIdOrSlug, jobId, input);
  }

  async listProjectRunEvidence(
    projectIdOrSlug: string,
    input: { limit?: number } = {},
  ): Promise<RunEvidenceSummary[]> {
    return this.memory.listProjectRunEvidence(projectIdOrSlug, input);
  }

  async getProjectRunEvidence(projectIdOrSlug: string, runId: string): Promise<RunEvidenceSnapshot> {
    return this.memory.getProjectRunEvidence(projectIdOrSlug, runId);
  }

  async getWorkItem(runId: string): Promise<WorkItem> {
    return this.runs.getWorkItem(runId);
  }

  async recordRunDeliveredContext(
    runId: string,
    payload: DeliveredContextPayload,
  ): Promise<RunEvidenceSnapshot> {
    return this.runs.recordRunDeliveredContext(runId, payload);
  }

  async finishRun(
    runId: string,
    payload: FinishRunPayload,
  ): Promise<void> {
    return this.runs.finishRun(runId, payload);
  }

  async addProjectTaskComment(
    projectIdOrSlug: string,
    taskKey: string,
    author: string,
    body: string,
  ): Promise<Comment | { duplicate: true }> {
    return this.tasks.addProjectTaskComment(projectIdOrSlug, taskKey, author, body);
  }

  async releaseProjectTask(
    projectIdOrSlug: string,
    taskKey: string,
    worker: string,
  ): Promise<ProjectTaskDetail> {
    return this.tasks.releaseProjectTask(projectIdOrSlug, taskKey, worker);
  }
}

export { AgentBoardApiClient as ApiClient };
