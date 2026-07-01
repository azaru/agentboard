import type {
  ClaimNextTaskInput,
  ClarificationThreadAnswerResult,
  ClarificationThreadProjection,
  Comment,
  ContextDoc,
  ContextResponse,
  ListTasksFilter,
  ProjectTaskCreateInput,
  ProjectTaskDetail,
  RunDetail,
  RunVerificationResult,
  TaskCompleteInput,
  TaskMetadata,
  TaskRunCreateInput,
} from '@agentboard/contracts';
import {
  ClarificationThreadAnswerResultSchema,
  ClarificationThreadProjectionSchema,
  CommentSchema,
  ContextDocSchema,
  ContextResponseSchema,
  ProjectTaskDetailSchema,
  RunDetailSchema,
} from '@agentboard/contracts';
import type { ApiRequester } from '../http.js';
import { throwApiResponseError } from '../http.js';

export class ProjectTaskResource {
  constructor(private readonly api: ApiRequester) {}

  async listProjectTasks(
    projectIdOrSlug: string,
    filter: ListTasksFilter = {},
  ): Promise<ProjectTaskDetail[]> {
    const qs = taskListQuery(filter);
    const { status, body } = await this.api.request<ProjectTaskDetail[]>(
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
    return ProjectTaskDetailSchema.array().parse(body);
  }

  async createProjectTask(
    projectIdOrSlug: string,
    input: ProjectTaskCreateInput,
  ): Promise<ProjectTaskDetail> {
    const { status, body } = await this.api.request<ProjectTaskDetail>(
      'POST',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/tasks`,
      input,
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to create project task for ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return ProjectTaskDetailSchema.parse(body);
  }

  async claimNextProjectTask(
    projectIdOrSlug: string,
    input: ClaimNextTaskInput,
  ): Promise<ProjectTaskDetail | null> {
    const { status, body } = await this.api.request<ProjectTaskDetail | null>(
      'POST',
      `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/tasks/claim-next`,
      {
        state: input.state,
        worker: input.worker,
        ttlSeconds: input.ttlSeconds,
        source: input.source,
        metadataFilter: input.metadataFilter,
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
    return ProjectTaskDetailSchema.parse(body);
  }

  async getProjectTask(projectIdOrSlug: string, taskKey: string): Promise<ProjectTaskDetail> {
    const { status, body } = await this.api.request<ProjectTaskDetail>(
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
    return ProjectTaskDetailSchema.parse(body);
  }

  async updateProjectTaskMetadata(
    projectIdOrSlug: string,
    taskKey: string,
    metadata: TaskMetadata,
  ): Promise<ProjectTaskDetail> {
    const { status, body } = await this.api.request<ProjectTaskDetail>(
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
    return ProjectTaskDetailSchema.parse(body);
  }

  async getProjectTaskContext(
    projectIdOrSlug: string,
    taskKey: string,
  ): Promise<ContextResponse> {
    const { status, body } = await this.api.request<ContextResponse>(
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
    return ContextResponseSchema.parse(body);
  }

  async getProjectTaskClarification(
    projectIdOrSlug: string,
    taskKey: string,
  ): Promise<ClarificationThreadProjection> {
    const { status, body } = await this.api.request<ClarificationThreadProjection>(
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
    return ClarificationThreadProjectionSchema.parse(body);
  }

  async answerProjectTaskClarification(
    projectIdOrSlug: string,
    taskKey: string,
    threadId: string,
    bodyText: string,
    externalId?: string,
  ): Promise<ClarificationThreadAnswerResult> {
    const { status, body } = await this.api.request<ClarificationThreadAnswerResult>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/clarification/${encodeURIComponent(threadId)}/answer`,
      {
        body: bodyText,
        externalId,
      },
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to answer clarification thread ${threadId} for task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return ClarificationThreadAnswerResultSchema.parse(body);
  }

  async attachProjectTaskContext(
    projectIdOrSlug: string,
    taskKey: string,
    input: { name: string; content: string; createdBy: string },
  ): Promise<ContextDoc> {
    const { status, body } = await this.api.request<ContextDoc>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/context`,
      {
        name: input.name,
        content: input.content,
        createdBy: input.createdBy,
      },
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to attach context to task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return ContextDocSchema.parse(body);
  }

  async moveProjectTask(
    projectIdOrSlug: string,
    taskKey: string,
    to: string,
  ): Promise<ProjectTaskDetail> {
    const { status, body } = await this.api.request<ProjectTaskDetail>(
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
    return ProjectTaskDetailSchema.parse(body);
  }

  async checkProjectTaskChecklistItem(
    projectIdOrSlug: string,
    taskKey: string,
    item: string,
  ): Promise<void> {
    const { status, body } = await this.api.request<{ ok: boolean }>(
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
    const { status, body } = await this.api.request<ProjectTaskDetail>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/claim`,
      {
        worker,
        ttlSeconds,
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
    return ProjectTaskDetailSchema.parse(body);
  }

  async completeProjectTask(
    projectIdOrSlug: string,
    taskKey: string,
    input: TaskCompleteInput = {},
  ): Promise<ProjectTaskDetail> {
    const { status, body } = await this.api.request<ProjectTaskDetail>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/done`,
      input.output === undefined ? {} : { output: input.output },
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to complete task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return ProjectTaskDetailSchema.parse(body);
  }

  async createProjectTaskRun(
    projectIdOrSlug: string,
    taskKey: string,
    input: TaskRunCreateInput,
  ): Promise<RunDetail> {
    const { status, body } = await this.api.request<RunDetail>(
      'POST',
      `${projectTaskPath(projectIdOrSlug, taskKey)}/runs`,
      {
        workflow: input.workflow,
        workflowConfig: input.workflowConfig,
        agentProfile: input.agentProfile,
      },
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to create run for task ${taskKey} in project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return RunDetailSchema.parse(body);
  }

  async reportTaskVerification(
    projectIdOrSlug: string,
    taskKey: string,
    payload: { verification: RunVerificationResult; reportedBy: string; branch?: string },
  ): Promise<void> {
    const { status, body } = await this.api.request<unknown>(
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

  async addProjectTaskComment(
    projectIdOrSlug: string,
    taskKey: string,
    author: string,
    body: string,
  ): Promise<Comment | { duplicate: true }> {
    const { status, body: responseBody } = await this.api.request<Comment | { duplicate: true }>(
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
    if (
      responseBody !== null &&
      typeof responseBody === 'object' &&
      'duplicate' in responseBody &&
      responseBody.duplicate === true
    ) {
      return { duplicate: true };
    }
    return CommentSchema.parse(responseBody);
  }

  async releaseProjectTask(
    projectIdOrSlug: string,
    taskKey: string,
    worker: string,
  ): Promise<ProjectTaskDetail> {
    const { status, body } = await this.api.request<ProjectTaskDetail>(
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
    return ProjectTaskDetailSchema.parse(body);
  }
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
  if (filter.claimedBy) params.set('claimedBy', filter.claimedBy);
  if (filter.externalProvider) params.set('externalProvider', filter.externalProvider);
  if (filter.includeDeleted !== undefined) params.set('includeDeleted', String(filter.includeDeleted));
  return params;
}

function searchParamsQuery(params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}
