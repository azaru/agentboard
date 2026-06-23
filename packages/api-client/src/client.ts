import type {
  ApiError,
  ClaimNextTaskInput,
  Comment,
  ContextDoc,
  ContextResponse,
  FinishRunPayload,
  ListTasksFilter,
  PendingRun,
  ProjectTaskDetail,
  ProjectSummary,
  RunDetail,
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
    actor: string,
  ): Promise<ProjectTaskDetail> {
    const { status, body } = await this.request<ProjectTaskDetail>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/move`,
      { to, actor },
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

  async claimProjectTask(
    projectIdOrSlug: string,
    taskKey: string,
    worker: string,
    ttlSeconds: number,
  ): Promise<ProjectTaskDetail> {
    const { status, body } = await this.request<ProjectTaskDetail>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/claim`,
      {
        worker,
        ttl_seconds: ttlSeconds,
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

  async finishRun(runId: string, payload: FinishRunPayload): Promise<void> {
    const { status } = await this.request<unknown>(
      'POST',
      `/v1/runs/${runId}/finish`,
      payload,
    );
    if (status !== 200) {
      throw new Error(`Failed to finish run ${runId}: HTTP ${status}`);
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

function taskListParams(filter: ListTasksFilter): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.state) params.set('state', filter.state);
  if (filter.claimedBy) params.set('claimed', filter.claimedBy);
  return params;
}

function searchParamsQuery(params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}
