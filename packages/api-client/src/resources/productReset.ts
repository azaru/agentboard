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
  RunnerPairingCreateInput,
  RunnerPairingCreated,
  RunnerPairingExchangeInput,
  RunnerPairingExchangeResult,
  RepositoryMapping,
  RepositoryMappingInput,
  RunnerHeartbeatInput,
  RunnerRegistration,
} from '@agentboard/contracts';
import {
  AgentJobClaimInputSchema,
  AgentJobClaimResponseSchema,
  AgentJobCompleteInputSchema,
  AgentJobCompleteResponseSchema,
  AgentJobFailInputSchema,
  AgentJobFailResponseSchema,
  AgentJobHeartbeatInputSchema,
  AgentJobHeartbeatResponseSchema,
  AnswerCollaborativeEditInputSchema,
  ApproveCollaborativeEditInputSchema,
  CollaborativeEditApprovalResultSchema,
  CollaborativeEditSessionDetailSchema,
  CollaborativeEditSessionPublicSchema,
  CreateCollaborativeEditSessionInputSchema,
  CreateExecutionSessionInputSchema,
  ExecutionSessionSchema,
  RepositoryMappingInputSchema,
  RepositoryMappingSchema,
  RunnerHeartbeatInputSchema,
  RunnerPairingCreateInputSchema,
  RunnerPairingCreatedSchema,
  RunnerPairingExchangeInputSchema,
  RunnerPairingExchangeResultSchema,
  RunnerRegistrationSchema,
} from '@agentboard/contracts';
import type { ApiRequester } from '../http.js';
import { throwApiResponseError } from '../http.js';

/**
 * The public list filter is deliberately small.  The Jira identity itself is
 * represented by the canonical contract; the query fields below let the
 * control-plane route select sessions for one Jira work item without exposing
 * a second work-item DTO.
 */
export interface CollaborativeEditSessionListFilter {
  jiraIssueId?: string;
  jiraIssueKey?: string;
  stage?: CollaborativeEditStageKind;
  status?: CollaborativeEditSessionStatus;
}

export interface ProjectRepositoryListFilter {
  enabledOnly?: boolean;
}

export class CollaborativeEditResource {
  constructor(private readonly api: ApiRequester) {}

  async create(
    projectId: string,
    input: CreateCollaborativeEditSessionInput,
  ): Promise<CollaborativeEditSessionPublic> {
    // Create accepts a human Jira locator; the server resolves and persists the
    // provider's canonical issue identity before returning this response.
    const parsed = CreateCollaborativeEditSessionInputSchema.parse(input);
    const { status, body } = await this.api.request<unknown>(
      'POST',
      collaborativeEditSessionsPath(projectId),
      parsed,
    );
    return parseResponse(
      status,
      body,
      201,
      `Failed to create collaborative edit session for project ${projectId}: HTTP ${status}`,
      CollaborativeEditSessionPublicSchema,
    );
  }

  async list(
    projectId: string,
    filter: CollaborativeEditSessionListFilter = {},
  ): Promise<CollaborativeEditSessionPublic[]> {
    const params = new URLSearchParams();
    if (filter.jiraIssueId) params.set('jiraIssueId', filter.jiraIssueId);
    if (filter.jiraIssueKey) params.set('jiraIssueKey', filter.jiraIssueKey);
    if (filter.stage) params.set('stage', filter.stage);
    if (filter.status) params.set('status', filter.status);
    const { status, body } = await this.api.request<unknown>(
      'GET',
      `${collaborativeEditSessionsPath(projectId)}${queryString(params)}`,
    );
    return parseResponse(
      status,
      body,
      200,
      `Failed to list collaborative edit sessions for project ${projectId}: HTTP ${status}`,
      CollaborativeEditSessionPublicSchema.array(),
    );
  }

  async get(projectId: string, sessionId: string): Promise<CollaborativeEditSessionPublic> {
    const { status, body } = await this.api.request<unknown>(
      'GET',
      collaborativeEditSessionPath(projectId, sessionId),
    );
    return parseResponse(
      status,
      body,
      200,
      `Failed to get collaborative edit session ${sessionId} for project ${projectId}: HTTP ${status}`,
      CollaborativeEditSessionPublicSchema,
    );
  }

  async getWorkspace(
    projectId: string,
    sessionId: string,
  ): Promise<CollaborativeEditSessionDetail> {
    const { status, body } = await this.api.request<unknown>(
      'GET',
      `${collaborativeEditSessionPath(projectId, sessionId)}/workspace`,
    );
    return parseResponse(
      status,
      body,
      200,
      `Failed to get collaborative edit workspace ${sessionId} for project ${projectId}: HTTP ${status}`,
      CollaborativeEditSessionDetailSchema,
    );
  }

  async answer(
    projectId: string,
    sessionId: string,
    input: AnswerCollaborativeEditInput,
  ): Promise<CollaborativeEditSessionDetail> {
    const parsed = AnswerCollaborativeEditInputSchema.parse(input);
    const { status, body } = await this.api.request<unknown>(
      'POST',
      `${collaborativeEditSessionPath(projectId, sessionId)}/answer`,
      parsed,
    );
    return parseResponse(
      status,
      body,
      200,
      `Failed to answer collaborative edit question ${parsed.questionId} for session ${sessionId}: HTTP ${status}`,
      CollaborativeEditSessionDetailSchema,
    );
  }

  async approve(
    projectId: string,
    sessionId: string,
    input: ApproveCollaborativeEditInput,
  ): Promise<CollaborativeEditApprovalResult> {
    const parsed = ApproveCollaborativeEditInputSchema.parse(input);
    const { status, body } = await this.api.request<unknown>(
      'POST',
      `${collaborativeEditSessionPath(projectId, sessionId)}/approve`,
      parsed,
    );
    return parseResponse(
      status,
      body,
      200,
      `Failed to approve collaborative edit session ${sessionId}: HTTP ${status}`,
      CollaborativeEditApprovalResultSchema,
    );
  }
}

export class RunnerResource {
  constructor(private readonly api: ApiRequester) {}

  async createPairing(
    projectId: string,
    input: RunnerPairingCreateInput,
  ): Promise<RunnerPairingCreated> {
    const parsed = RunnerPairingCreateInputSchema.parse(input);
    const { status, body } = await this.api.request<unknown>(
      'POST',
      runnerPairingsPath(projectId),
      parsed,
    );
    return parseResponse(
      status,
      body,
      201,
      `Failed to create runner pairing for project ${projectId}: HTTP ${status}`,
      RunnerPairingCreatedSchema,
    );
  }

  async exchangePairing(
    input: RunnerPairingExchangeInput,
  ): Promise<RunnerPairingExchangeResult> {
    const parsed = RunnerPairingExchangeInputSchema.parse(input);
    const { status, body } = await this.api.request<unknown>(
      'POST',
      '/v1/runner-pairings/exchange',
      parsed,
    );
    return parseResponse(
      status,
      body,
      201,
      `Failed to exchange runner pairing: HTTP ${status}`,
      RunnerPairingExchangeResultSchema,
    );
  }

  async list(projectId: string): Promise<RunnerRegistration[]> {
    const { status, body } = await this.api.request<unknown>('GET', runnersPath(projectId));
    return parseResponse(
      status,
      body,
      200,
      `Failed to list runners for project ${projectId}: HTTP ${status}`,
      RunnerRegistrationSchema.array(),
    );
  }

  async heartbeat(
    projectId: string,
    runnerId: string,
    input: RunnerHeartbeatInput = {},
  ): Promise<RunnerRegistration> {
    const parsed = RunnerHeartbeatInputSchema.parse(input);
    const { status, body } = await this.api.request<unknown>(
      'POST',
      `${runnerPath(projectId, runnerId)}/heartbeat`,
      parsed,
    );
    return parseResponse(
      status,
      body,
      200,
      `Failed to heartbeat runner ${runnerId} for project ${projectId}: HTTP ${status}`,
      RunnerRegistrationSchema,
    );
  }
}

export class ProjectRepositoryResource {
  constructor(private readonly api: ApiRequester) {}

  async register(projectId: string, input: RepositoryMappingInput): Promise<RepositoryMapping> {
    // Registration accepts owner/name or fullName only. GitHub-derived ids and
    // branch metadata are returned by the provider and never trusted from UI.
    const parsed = RepositoryMappingInputSchema.parse(input);
    const { status, body } = await this.api.request<unknown>(
      'POST',
      repositoriesPath(projectId),
      parsed,
    );
    return parseResponse(
      status,
      body,
      201,
      `Failed to register repository mapping for project ${projectId}: HTTP ${status}`,
      RepositoryMappingSchema,
    );
  }

  async list(
    projectId: string,
    filter: ProjectRepositoryListFilter = {},
  ): Promise<RepositoryMapping[]> {
    const params = new URLSearchParams();
    if (filter.enabledOnly !== undefined) params.set('enabledOnly', String(filter.enabledOnly));
    const { status, body } = await this.api.request<unknown>(
      'GET',
      `${repositoriesPath(projectId)}${queryString(params)}`,
    );
    return parseResponse(
      status,
      body,
      200,
      `Failed to list repository mappings for project ${projectId}: HTTP ${status}`,
      RepositoryMappingSchema.array(),
    );
  }
}

export class AgentJobResource {
  constructor(private readonly api: ApiRequester) {}

  async claim(
    projectId: string,
    input: AgentJobClaimInput,
  ): Promise<AgentJobClaimResponse | null> {
    const parsed = AgentJobClaimInputSchema.parse(input);
    const { status, body } = await this.api.request<unknown>(
      'POST',
      `${agentJobsPath(projectId)}/claim`,
      parsed,
    );
    if (status === 204) return null;
    return parseResponse(
      status,
      body,
      200,
      `Failed to claim an agent job for project ${projectId}: HTTP ${status}`,
      AgentJobClaimResponseSchema,
    );
  }

  async heartbeat(
    projectId: string,
    jobId: string,
    input: AgentJobHeartbeatInput,
  ): Promise<AgentJobHeartbeatResponse> {
    const parsed = AgentJobHeartbeatInputSchema.parse(input);
    const { status, body } = await this.api.request<unknown>(
      'POST',
      `${agentJobPath(projectId, jobId)}/heartbeat`,
      parsed,
    );
    return parseResponse(
      status,
      body,
      200,
      `Failed to heartbeat agent job ${jobId} for project ${projectId}: HTTP ${status}`,
      AgentJobHeartbeatResponseSchema,
    );
  }

  async complete(
    projectId: string,
    jobId: string,
    input: AgentJobCompleteInput,
  ): Promise<AgentJobCompleteResponse> {
    const parsed = AgentJobCompleteInputSchema.parse(input);
    const { status, body } = await this.api.request<unknown>(
      'POST',
      `${agentJobPath(projectId, jobId)}/complete`,
      parsed,
    );
    return parseResponse(
      status,
      body,
      200,
      `Failed to complete agent job ${jobId} for project ${projectId}: HTTP ${status}`,
      AgentJobCompleteResponseSchema,
    );
  }

  async fail(
    projectId: string,
    jobId: string,
    input: AgentJobFailInput,
  ): Promise<AgentJobFailResponse> {
    const parsed = AgentJobFailInputSchema.parse(input);
    const { status, body } = await this.api.request<unknown>(
      'POST',
      `${agentJobPath(projectId, jobId)}/fail`,
      parsed,
    );
    return parseResponse(
      status,
      body,
      200,
      `Failed to fail agent job ${jobId} for project ${projectId}: HTTP ${status}`,
      AgentJobFailResponseSchema,
    );
  }
}

export class ExecutionResource {
  constructor(private readonly api: ApiRequester) {}

  async create(
    projectId: string,
    input: CreateExecutionSessionInput,
  ): Promise<ExecutionSession> {
    const parsed = CreateExecutionSessionInputSchema.parse(input);
    const { status, body } = await this.api.request<unknown>(
      'POST',
      executionSessionsPath(projectId),
      parsed,
    );
    return parseResponse(
      status,
      body,
      201,
      `Failed to create execution session for project ${projectId}: HTTP ${status}`,
      ExecutionSessionSchema,
    );
  }

  async list(projectId: string): Promise<ExecutionSession[]> {
    const { status, body } = await this.api.request<unknown>(
      'GET',
      executionSessionsPath(projectId),
    );
    return parseResponse(
      status,
      body,
      200,
      `Failed to list execution sessions for project ${projectId}: HTTP ${status}`,
      ExecutionSessionSchema.array(),
    );
  }

  async get(projectId: string, sessionId: string): Promise<ExecutionSession> {
    const { status, body } = await this.api.request<unknown>(
      'GET',
      executionSessionPath(projectId, sessionId),
    );
    return parseResponse(
      status,
      body,
      200,
      `Failed to get execution session ${sessionId} for project ${projectId}: HTTP ${status}`,
      ExecutionSessionSchema,
    );
  }

}

function parseResponse<T>(
  status: number,
  body: unknown,
  expectedStatus: number,
  fallbackMessage: string,
  schema: { parse(value: unknown): T },
): T {
  if (status !== expectedStatus) {
    throwApiResponseError(status, body, fallbackMessage);
  }
  return schema.parse(body);
}

function projectPath(projectId: string): string {
  return `/v1/projects/${encodeURIComponent(projectId)}`;
}

function collaborativeEditSessionsPath(projectId: string): string {
  return `${projectPath(projectId)}/collaborative-edit-sessions`;
}

function collaborativeEditSessionPath(projectId: string, sessionId: string): string {
  return `${collaborativeEditSessionsPath(projectId)}/${encodeURIComponent(sessionId)}`;
}

function runnersPath(projectId: string): string {
  return `${projectPath(projectId)}/runners`;
}

function runnerPairingsPath(projectId: string): string {
  return `${projectPath(projectId)}/runner-pairings`;
}

function runnerPath(projectId: string, runnerId: string): string {
  return `${runnersPath(projectId)}/${encodeURIComponent(runnerId)}`;
}

function repositoriesPath(projectId: string): string {
  return `${projectPath(projectId)}/repositories`;
}

function agentJobsPath(projectId: string): string {
  return `${projectPath(projectId)}/agent-jobs`;
}

function agentJobPath(projectId: string, jobId: string): string {
  return `${agentJobsPath(projectId)}/${encodeURIComponent(jobId)}`;
}

function executionSessionsPath(projectId: string): string {
  return `${projectPath(projectId)}/execution-sessions`;
}

function executionSessionPath(projectId: string, sessionId: string): string {
  return `${executionSessionsPath(projectId)}/${encodeURIComponent(sessionId)}`;
}

function queryString(params: URLSearchParams): string {
  const query = params.toString();
  return query ? `?${query}` : '';
}
