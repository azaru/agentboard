import {
  CommentSchema,
  ClarificationThreadAnswerResultSchema,
  ClarificationThreadProjectionSchema,
  ContextDocSchema,
  ContextResponseSchema,
  ProjectTaskDetailSchema,
  TaskRunSummarySchema,
  type ClarificationThreadAnswerResult,
  type ClarificationThreadProjection,
  type Comment,
  type ContextDoc,
  type ContextResponse,
  type ProjectTaskDetail,
  type TaskRunSummary,
} from '@agentboard/contracts';
import type {
  Comment as CoreComment,
  ContextDoc as CoreContextDoc,
  ClarificationThread as CoreClarificationThread,
  ClarificationThreadProjection as CoreClarificationThreadProjection,
  Project,
  Run,
  Task,
} from '@agentboard/core';

export type ProjectTaskDto = ProjectTaskDetail;

function isoDate(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export function toTaskRunSummaryDto(run: Run): TaskRunSummary {
  return TaskRunSummarySchema.parse({
    id: run.id,
    taskId: run.taskId,
    task: run.task,
    workflow: run.workflow,
    dedupKey: run.dedupKey,
    status: run.status,
    worker: run.worker,
    workflowConfig: run.workflowConfig,
    agentProfileId: run.agentProfileId,
    agentProfileSnapshot: run.agentProfileSnapshot,
    output: run.output,
    error: run.error,
    startedAt: isoDate(run.startedAt),
    finishedAt: isoDate(run.finishedAt),
    createdAt: run.createdAt.toISOString(),
  });
}

export function toTaskRunSummaryDtos(runs: Run[]): TaskRunSummary[] {
  return runs.map(toTaskRunSummaryDto);
}

export function toContextDocDto(doc: CoreContextDoc): ContextDoc {
  return ContextDocSchema.parse({
    name: doc.name,
    version: doc.version,
    content: doc.content,
    createdBy: doc.createdBy,
    createdAt: doc.createdAt.toISOString(),
  });
}

export function toContextDocDtos(docs: CoreContextDoc[]): ContextDoc[] {
  return docs.map(toContextDocDto);
}

export function toContextResponseDto(docs: CoreContextDoc[]): ContextResponse {
  return ContextResponseSchema.parse({ docs: toContextDocDtos(docs) });
}

export function toCommentDto(comment: CoreComment): Comment {
  return CommentSchema.parse({
    id: comment.id,
    taskId: comment.taskId,
    author: comment.author,
    body: comment.body,
    externalId: comment.externalId,
    createdAt: comment.createdAt.toISOString(),
  });
}

export function toCommentDtos(comments: CoreComment[]): Comment[] {
  return comments.map(toCommentDto);
}

function toClarificationThreadDto(thread: CoreClarificationThread) {
  return {
    threadId: thread.threadId,
    status: thread.status,
    workflow: thread.workflow,
    agentProfileKey: thread.agentProfileKey,
    audience: thread.audience,
    question: thread.question,
    askedBy: thread.askedBy,
    answeredBy: thread.answeredBy,
    openedByRunId: thread.openedByRunId,
    closedByRunId: thread.closedByRunId,
    askedCommentId: thread.askedCommentId,
    answeredCommentId: thread.answeredCommentId,
    openedAt: isoDate(thread.openedAt),
    answeredAt: isoDate(thread.answeredAt),
  };
}

export function toClarificationThreadProjectionDto(
  projection: CoreClarificationThreadProjection
): ClarificationThreadProjection {
  return ClarificationThreadProjectionSchema.parse({
    taskKey: projection.taskKey,
    openThread: projection.openThread ? toClarificationThreadDto(projection.openThread) : null,
    threads: projection.threads.map(toClarificationThreadDto),
  });
}

export function toClarificationThreadAnswerResultDto(input: {
  comment: CoreComment | null;
  projection: CoreClarificationThreadProjection;
}): ClarificationThreadAnswerResult {
  return ClarificationThreadAnswerResultSchema.parse({
    comment: input.comment ? toCommentDto(input.comment) : null,
    projection: toClarificationThreadProjectionDto(input.projection),
  });
}

export function toProjectTaskDto(
  project: Pick<Project, 'id'>,
  task: Task,
  detail: {
    context?: CoreContextDoc[];
    runs?: Run[];
  } = {},
): ProjectTaskDto {
  return ProjectTaskDetailSchema.parse({
    id: task.id,
    projectId: project.id,
    key: task.key,
    title: task.title,
    description: task.description,
    state: task.state,
    metadata: task.metadata,
    externalProvider: task.externalProvider,
    externalId: task.externalId,
    externalDeletedAt: isoDate(task.externalDeletedAt),
    claimedBy: task.claimedBy,
    leaseExpiresAt: isoDate(task.leaseExpiresAt),
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    context: detail.context ? toContextDocDtos(detail.context) : undefined,
    runs: detail.runs ? toTaskRunSummaryDtos(detail.runs) : undefined,
  });
}
