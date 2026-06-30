import type {
  ApiError,
  ClaimNextTaskInput,
  ClarificationThreadAnswerResult,
  ClarificationThreadProjection,
  Comment,
  ContextDoc,
  ContextResponse,
  DesignDecision,
  DocumentationDocument,
  DocumentationEvidence,
  DocumentationSyncIssue,
  DeliveredContextPayload,
  FinishRunPayload,
  ListTasksFilter,
  PendingRun,
  AdapterProviderSummary,
  ProjectCreateInput,
  ProjectCreateResponse,
  ProjectDashboard,
  ProjectAdoption,
  ProjectAuditEvent,
  ProjectIntegration,
  ProjectIntegrationCreateInput,
  ProjectIntegrationDiscoverInput,
  ProjectIntegrationDiscoveryResult,
  ProjectIntegrationUpdateInput,
  ProjectTaskDetail,
  ProjectSummary,
  ProjectTemplate,
  RunEvidenceSnapshot,
  RunEvidenceSummary,
  RunDetail,
  RunVerificationResult,
  WorkItem,
} from './dto.js';

export interface ApiResponse<T> {
  status: number;
  ok: boolean;
  body: T;
}

export class AgentBoardApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly apiError: ApiError,
  ) {
    super(apiError.message);
    this.name = 'AgentBoardApiError';
  }
}

export class AgentBoardApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token?: string,
  ) {}

  async raw<T>(path: string, options: RequestInit = {}): Promise<ApiResponse<T>> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string> | undefined),
    };
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    let resp: Response;
    try {
      resp = await fetch(url, { ...options, headers });
    } catch (err) {
      throw new Error(`Network error: ${(err as Error).message}`);
    }

    if (resp.status === 204) {
      return { status: resp.status, ok: resp.ok, body: null as T };
    }

    const text = await resp.text();
    let body: T;
    try {
      body = JSON.parse(text) as T;
    } catch {
      body = text as T;
    }

    return { status: resp.status, ok: resp.ok, body };
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<ApiResponse<T>> {
    return this.raw<T>(path, {
      method,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  async listPendingRuns(): Promise<PendingRun[]> {
    const { status, body } = await this.request<PendingRun[]>(
      'GET',
      '/v1/runs?status=pending',
    );
    if (status !== 200) {
      throw new Error(`Failed to list pending runs: HTTP ${status}`);
    }
    return body;
  }

  async startRun(runId: string, worker: string): Promise<{ started: boolean }> {
    const { status } = await this.request<unknown>('POST', `/v1/runs/${runId}/start`, {
      worker,
    });
    if (status === 409) {
      return { started: false };
    }
    if (status !== 200) {
      throw new Error(`Failed to start run ${runId}: HTTP ${status}`);
    }
    return { started: true };
  }

  async listProjectTemplates(): Promise<ProjectTemplate[]> {
    const { status, body } = await this.request<ProjectTemplate[]>(
      'GET',
      '/v1/project-templates',
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list project templates: HTTP ${status}`,
      );
    }
    return body;
  }

  async listAdapterProviders(): Promise<AdapterProviderSummary[]> {
    const { status, body } = await this.request<AdapterProviderSummary[]>(
      'GET',
      '/v1/adapter-providers',
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list adapter providers: HTTP ${status}`,
      );
    }
    return body;
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const { status, body } = await this.request<ProjectSummary[]>(
      'GET',
      '/v1/projects',
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list projects: HTTP ${status}`,
      );
    }
    return body;
  }

  async createProject(input: ProjectCreateInput): Promise<ProjectCreateResponse> {
    const { status, body } = await this.request<ProjectCreateResponse>(
      'POST',
      '/v1/projects',
      input,
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to create project: HTTP ${status}`,
      );
    }
    return body;
  }

  async getProject(projectIdOrSlug: string): Promise<ProjectSummary> {
    const { status, body } = await this.request<ProjectSummary>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async listProjectIntegrations(projectIdOrSlug: string): Promise<ProjectIntegration[]> {
    const { status, body } = await this.request<ProjectIntegration[]>(
      'GET',
      projectIntegrationsPath(projectIdOrSlug),
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list integrations for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async createProjectIntegration(
    projectIdOrSlug: string,
    input: ProjectIntegrationCreateInput,
  ): Promise<ProjectIntegration> {
    const { status, body } = await this.request<ProjectIntegration>(
      'POST',
      projectIntegrationsPath(projectIdOrSlug),
      input,
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to create integration for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async discoverProjectIntegrationSettings(
    projectIdOrSlug: string,
    input: ProjectIntegrationDiscoverInput,
  ): Promise<ProjectIntegrationDiscoveryResult> {
    const { status, body } = await this.request<ProjectIntegrationDiscoveryResult>(
      'POST',
      `${projectIntegrationsPath(projectIdOrSlug)}/discover`,
      input,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to discover integration settings for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async updateProjectIntegration(
    projectIdOrSlug: string,
    integrationId: string,
    input: ProjectIntegrationUpdateInput,
  ): Promise<ProjectIntegration> {
    const { status, body } = await this.request<ProjectIntegration>(
      'PATCH',
      `${projectIntegrationsPath(projectIdOrSlug)}/${encodeURIComponent(integrationId)}`,
      input,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to update integration ${integrationId} for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async syncProjectIntegration(projectIdOrSlug: string, integrationId: string): Promise<unknown> {
    const { status, body } = await this.request<unknown>(
      'POST',
      `${projectIntegrationsPath(projectIdOrSlug)}/${encodeURIComponent(integrationId)}/sync`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to sync integration ${integrationId} for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async listProjectTasks(
    projectIdOrSlug: string,
    filter: ListTasksFilter = {},
  ): Promise<ProjectTaskDetail[]> {
    const qs = taskListQuery(filter);
    const { status, body } = await this.request<ProjectTaskDetail[]>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/tasks${qs}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list project tasks for ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async createProjectTask(
    projectIdOrSlug: string,
    input: {
      title: string;
      description?: string;
      state?: string;
      externalProvider?: string;
      externalId?: string;
      metadata?: Record<string, unknown>;
    },
  ): Promise<ProjectTaskDetail> {
    const { status, body } = await this.request<ProjectTaskDetail>(
      'POST',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/tasks`,
      {
        title: input.title,
        description: input.description,
        state: input.state,
        external_provider: input.externalProvider,
        external_id: input.externalId,
        metadata: input.metadata,
      },
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to create project task for ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async getProjectAdoption(
    projectIdOrSlug: string,
    input: { windowDays?: number } = {},
  ): Promise<ProjectAdoption> {
    const qs = input.windowDays !== undefined ? `?windowDays=${encodeURIComponent(String(input.windowDays))}` : '';
    const { status, body } = await this.request<ProjectAdoption>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/adoption${qs}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get project adoption for ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async getProjectDashboard(
    projectIdOrSlug: string,
    input: { windowDays?: number } = {},
  ): Promise<ProjectDashboard> {
    const qs = input.windowDays !== undefined ? `?windowDays=${encodeURIComponent(String(input.windowDays))}` : '';
    const { status, body } = await this.request<ProjectDashboard>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/dashboard${qs}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get project dashboard for ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async getProjectAudit(
    projectIdOrSlug: string,
    input: { actor?: string; type?: string; since?: string; until?: string; limit?: number } = {},
  ): Promise<ProjectAuditEvent[]> {
    const params = new URLSearchParams();
    if (input.actor) params.set('actor', input.actor);
    if (input.type) params.set('type', input.type);
    if (input.since) params.set('since', input.since);
    if (input.until) params.set('until', input.until);
    if (input.limit !== undefined) params.set('limit', String(input.limit));
    const qs = params.toString() ? `?${params.toString()}` : '';
    const { status, body } = await this.request<ProjectAuditEvent[]>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/audit${qs}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get project audit for ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async claimNextProjectTask(
    projectIdOrSlug: string,
    input: ClaimNextTaskInput,
  ): Promise<ProjectTaskDetail | null> {
    const { status, body } = await this.request<ProjectTaskDetail | null>(
      'POST',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/tasks/claim-next`,
      {
        state: input.state,
        worker: input.worker,
        ttl_seconds: input.ttlSeconds,
        source: input.source,
        metadata_filter: input.metadataFilter,
      },
    );
    if (status === 204) return null;
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to claim next project task for ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async getProjectTask(projectIdOrSlug: string, taskKey: string): Promise<ProjectTaskDetail> {
    const { status, body } = await this.request<ProjectTaskDetail>(
      'GET',
      projectTaskPath(projectIdOrSlug, taskKey),
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async updateProjectTaskMetadata(
    projectIdOrSlug: string,
    taskKey: string,
    metadata: Record<string, unknown>,
  ): Promise<ProjectTaskDetail> {
    const { status, body } = await this.request<ProjectTaskDetail>(
      'PATCH',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/metadata`,
      { metadata },
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to update metadata for task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async getProjectTaskContext(
    projectIdOrSlug: string,
    taskKey: string,
  ): Promise<ContextResponse> {
    const { status, body } = await this.request<ContextResponse>(
      'GET',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/context`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get context for task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async getProjectTaskClarification(
    projectIdOrSlug: string,
    taskKey: string,
  ): Promise<ClarificationThreadProjection> {
    const { status, body } = await this.request<ClarificationThreadProjection>(
      'GET',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/clarification`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get clarification thread for task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async answerProjectTaskClarification(
    projectIdOrSlug: string,
    taskKey: string,
    threadId: string,
    bodyText: string,
    externalId?: string,
  ): Promise<ClarificationThreadAnswerResult> {
    const { status, body } = await this.request<ClarificationThreadAnswerResult>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/clarification/${encodeURIComponent(threadId)}/answer`,
      {
        body: bodyText,
        external_id: externalId,
      },
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to answer clarification thread ${threadId} for task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async attachProjectTaskContext(
    projectIdOrSlug: string,
    taskKey: string,
    input: { name: string; content: string; createdBy: string },
  ): Promise<ContextDoc> {
    const { status, body } = await this.request<ContextDoc>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/context`,
      {
        name: input.name,
        content: input.content,
        created_by: input.createdBy,
      },
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to attach context to task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async moveProjectTask(
    projectIdOrSlug: string,
    taskKey: string,
    to: string,
  ): Promise<ProjectTaskDetail> {
    const { status, body } = await this.request<ProjectTaskDetail>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/move`,
      { to },
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to move task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async checkProjectTaskChecklistItem(
    projectIdOrSlug: string,
    taskKey: string,
    item: string,
  ): Promise<void> {
    const { status, body } = await this.request<{ ok: boolean }>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/checklist/items`,
      { item },
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to check checklist item for task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
  }

  async claimProjectTask(
    projectIdOrSlug: string,
    taskKey: string,
    worker: string,
    ttlSeconds: number,
    source?: string,
  ): Promise<ProjectTaskDetail> {
    const { status, body } = await this.request<ProjectTaskDetail>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/claim`,
      {
        worker,
        ttl_seconds: ttlSeconds,
        source,
      },
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to claim task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async completeProjectTask(
    projectIdOrSlug: string,
    taskKey: string,
    input: { worker: string; output?: unknown },
  ): Promise<ProjectTaskDetail> {
    const { status, body } = await this.request<ProjectTaskDetail>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/done`,
      input.output === undefined
        ? { worker: input.worker }
        : { worker: input.worker, output: input.output },
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to complete task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async createProjectTaskRun(
    projectIdOrSlug: string,
    taskKey: string,
    input: { workflow: string; workflowConfig?: unknown; agentProfile?: string },
  ): Promise<RunDetail> {
    const { status, body } = await this.request<RunDetail>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/runs`,
      {
        workflow: input.workflow,
        workflow_config: input.workflowConfig,
        agent_profile: input.agentProfile,
      },
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to create run for task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async reportTaskVerification(
    projectIdOrSlug: string,
    taskKey: string,
    payload: { verification: RunVerificationResult; reportedBy: string; branch?: string },
  ): Promise<void> {
    const { status, body } = await this.request<unknown>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/verification`,
      {
        verification: payload.verification,
        reportedBy: payload.reportedBy,
        ...(payload.branch ? { branch: payload.branch } : {}),
      },
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to report verification for task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
  }

  async searchProjectDocumentation(
    projectIdOrSlug: string,
    input: { query?: string; limit?: number } = {},
  ): Promise<DocumentationEvidence[]> {
    const { status, body } = await this.request<DocumentationEvidence[]>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/documentation${memoryQuery(input)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to search documentation for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async getProjectDocumentation(
    projectIdOrSlug: string,
    documentId: string,
  ): Promise<DocumentationDocument> {
    const { status, body } = await this.request<DocumentationDocument>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/documentation/${encodeURIComponent(documentId)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get documentation ${documentId} for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async listProjectDesignDecisions(
    projectIdOrSlug: string,
    input: { query?: string; area?: string; status?: DesignDecision['status']; limit?: number } = {},
  ): Promise<DesignDecision[]> {
    const { status, body } = await this.request<DesignDecision[]>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/design-decisions${designDecisionQuery(input)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list design decisions for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async getProjectDesignDecision(projectIdOrSlug: string, key: string): Promise<DesignDecision> {
    const { status, body } = await this.request<DesignDecision>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/design-decisions/${encodeURIComponent(key)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get design decision ${key} for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async listProjectMemorySyncIssues(
    projectIdOrSlug: string,
    input: { includeResolved?: boolean; limit?: number } = {},
  ): Promise<DocumentationSyncIssue[]> {
    const { status, body } = await this.request<DocumentationSyncIssue[]>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/memory/sync-issues${syncIssuesQuery(input)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list memory sync issues for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async listProjectRunEvidence(
    projectIdOrSlug: string,
    input: { limit?: number } = {},
  ): Promise<RunEvidenceSummary[]> {
    const { status, body } = await this.request<RunEvidenceSummary[]>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/run-evidence${memoryQuery(input)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list run evidence for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async getProjectRunEvidence(projectIdOrSlug: string, runId: string): Promise<RunEvidenceSnapshot> {
    const { status, body } = await this.request<RunEvidenceSnapshot>(
      'GET',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/run-evidence/${encodeURIComponent(runId)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get run evidence ${runId} for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }

  async getWorkItem(runId: string): Promise<WorkItem> {
    const { status, body } = await this.request<WorkItem>(
      'GET',
      `/v1/runs/${runId}/work-item`,
    );
    if (status !== 200) {
      throw new Error(`Failed to get work item for run ${runId}: HTTP ${status}`);
    }
    return body;
  }

  async recordRunDeliveredContext(runId: string, payload: DeliveredContextPayload): Promise<RunEvidenceSnapshot> {
    const { status, body } = await this.request<RunEvidenceSnapshot>(
      'POST',
      `/v1/runs/${runId}/delivered-context`,
      payload,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to record delivered context for run ${runId}: HTTP ${status}`,
      );
    }
    return body;
  }

  async finishRun(runId: string, payload: FinishRunPayload): Promise<void> {
    const { status, body } = await this.request<unknown>(
      'POST',
      `/v1/runs/${runId}/finish`,
      payload,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to finish run ${runId}: HTTP ${status}`,
      );
    }
  }

  async addProjectTaskComment(
    projectIdOrSlug: string,
    taskKey: string,
    author: string,
    body: string,
  ): Promise<Comment | { duplicate: true }> {
    const { status, body: responseBody } = await this.request<Comment | { duplicate: true }>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/comments`,
      { author, body },
    );
    if (status !== 200 && status !== 201) {
      throwApiResponseError(
        status,
        responseBody,
        `Failed to add comment to task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return responseBody;
  }

  async releaseProjectTask(
    projectIdOrSlug: string,
    taskKey: string,
    worker: string,
  ): Promise<ProjectTaskDetail> {
    const { status, body } = await this.request<ProjectTaskDetail>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/release`,
      { worker },
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to release task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return body;
  }
}

export { AgentBoardApiClient as ApiClient };

function throwApiResponseError(status: number, body: unknown, fallbackMessage: string): never {
  const apiError = parseApiError(body) ?? { code: 'unknown', message: fallbackMessage };
  throw new AgentBoardApiError(status, apiError);
}

function parseApiError(body: unknown): ApiError | null {
  if (body === null || typeof body !== 'object') return null;
  const error = (body as { error?: unknown }).error;
  if (error === null || typeof error !== 'object') return null;
  const code = (error as { code?: unknown }).code;
  const message = (error as { message?: unknown }).message;
  return typeof code === 'string' && typeof message === 'string'
    ? { code, message }
    : null;
}

function taskListQuery(filter: ListTasksFilter): string {
  return searchParamsQuery(taskListParams(filter));
}

function projectTaskPath(projectIdOrSlug: string, taskKey: string): string {
  return `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/tasks/${encodeURIComponent(taskKey)}`;
}

function projectIntegrationsPath(projectIdOrSlug: string): string {
  return `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/integrations`;
}

function taskListParams(filter: ListTasksFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.state) params.set('state', filter.state);
  if (filter.claimedBy) params.set('claimed', filter.claimedBy);
  return params;
}

function memoryQuery(input: { query?: string; limit?: number }): string {
  const params = new URLSearchParams();
  if (input.query) params.set('query', input.query);
  if (input.limit !== undefined) params.set('limit', String(input.limit));
  return searchParamsQuery(params);
}

function designDecisionQuery(input: {
  query?: string;
  area?: string;
  status?: string;
  limit?: number;
}): string {
  const params = new URLSearchParams();
  if (input.query) params.set('query', input.query);
  if (input.area) params.set('area', input.area);
  if (input.status) params.set('status', input.status);
  if (input.limit !== undefined) params.set('limit', String(input.limit));
  return searchParamsQuery(params);
}

function syncIssuesQuery(input: { includeResolved?: boolean; limit?: number }): string {
  const params = new URLSearchParams();
  if (input.includeResolved) params.set('include_resolved', 'true');
  if (input.limit !== undefined) params.set('limit', String(input.limit));
  return searchParamsQuery(params);
}

function searchParamsQuery(params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}
