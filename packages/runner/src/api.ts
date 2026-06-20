export interface PendingRun {
  id: string;
  taskId: string;
  task: { key: string };
  workflow: string;
  workflowConfig: unknown;
  agentProfileId?: string | null;
  agentProfileSnapshot?: unknown;
  status: string;
}

export interface TaskDetail {
  key: string;
  title: string;
  description: string;
  runs?: Array<{
    id: string;
    workflow: string;
    status: string;
    worker: string | null;
    error: string | null;
    createdAt: string;
  }>;
}

export interface ContextDoc {
  name: string;
  version: number;
  content: string;
}

export interface ContextResponse {
  docs: ContextDoc[];
}

export interface Comment {
  author: string;
  body: string;
  externalId: string | null;
  createdAt: string;
}

export interface WorkItem {
  run: PendingRun;
  task: TaskDetail;
  workflowConfig: unknown;
  agentProfileSnapshot: unknown;
  contextDocs: ContextDoc[];
  documentation?: Array<{
    id: string;
    title: string;
    url: string;
    spaceKey: string;
    score: number;
    content: string;
  }>;
  comments: Comment[];
  conversation: Comment[];
  previousRuns: NonNullable<TaskDetail['runs']>;
}

export class ApiClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: T }> {
    const url = `${this.baseUrl}${path}`;
    const resp = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    let respBody: T;
    const text = await resp.text();
    try {
      respBody = JSON.parse(text) as T;
    } catch {
      respBody = text as unknown as T;
    }

    return { status: resp.status, body: respBody };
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

  async claimTask(
    taskKey: string,
    worker: string,
    ttlSeconds: number,
  ): Promise<void> {
    const { status } = await this.request<unknown>('POST', `/v1/tasks/${taskKey}/claim`, {
      worker,
      ttl_seconds: ttlSeconds,
    });
    if (status !== 200) {
      throw new Error(`Failed to claim task ${taskKey}: HTTP ${status}`);
    }
  }

  async getTask(taskKey: string): Promise<TaskDetail> {
    const { status, body } = await this.request<TaskDetail>(
      'GET',
      `/v1/tasks/${taskKey}`,
    );
    if (status !== 200) {
      throw new Error(`Failed to get task ${taskKey}: HTTP ${status}`);
    }
    return body;
  }

  async getContext(taskKey: string): Promise<ContextResponse> {
    const { status, body } = await this.request<ContextResponse>(
      'GET',
      `/v1/tasks/${taskKey}/context`,
    );
    if (status !== 200) {
      throw new Error(`Failed to get context for task ${taskKey}: HTTP ${status}`);
    }
    return body;
  }

  async getComments(taskKey: string): Promise<Comment[]> {
    const { status, body } = await this.request<Comment[]>(
      'GET',
      `/v1/tasks/${taskKey}/comments`,
    );
    if (status !== 200) {
      throw new Error(`Failed to get comments for task ${taskKey}: HTTP ${status}`);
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

  async finishRun(
    runId: string,
    payload: {
      worker: string;
      status: 'succeeded' | 'failed' | 'waiting_on_human';
      output?: unknown;
      error?: string;
      artifacts?: Array<{ name: string; content: string; mimeType?: string }>;
      comments?: Array<{ body: string }>;
    },
  ): Promise<void> {
    const { status } = await this.request<unknown>(
      'POST',
      `/v1/runs/${runId}/finish`,
      payload,
    );
    if (status !== 200) {
      throw new Error(`Failed to finish run ${runId}: HTTP ${status}`);
    }
  }

  async addComment(
    taskKey: string,
    author: string,
    body: string,
  ): Promise<void> {
    const { status } = await this.request<unknown>(
      'POST',
      `/v1/tasks/${taskKey}/comments`,
      { author, body },
    );
    // Treat any non-2xx as non-fatal (best effort)
    if (status >= 500) {
      throw new Error(`Failed to add comment to task ${taskKey}: HTTP ${status}`);
    }
  }

  async releaseTask(taskKey: string, worker: string): Promise<void> {
    const { status } = await this.request<unknown>(
      'POST',
      `/v1/tasks/${taskKey}/release`,
      { worker },
    );
    // Treat 4xx/409 as fine — task may already be done/moved by the agent
    if (status >= 500) {
      throw new Error(`Failed to release task ${taskKey}: HTTP ${status}`);
    }
  }
}
