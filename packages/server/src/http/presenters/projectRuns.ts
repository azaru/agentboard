import {
  PendingRunSchema,
  RunDetailSchema,
  WorkItemSchema,
  type PendingRun,
  type RunDetail,
  type WorkItem,
} from '@agentboard/contracts';
import type {
  Run as CoreRun,
  RunWorkItem as CoreRunWorkItem,
} from '@agentboard/core';
import {
  toCommentDtos,
  toContextDocDtos,
  toProjectTaskDto,
  toTaskRunSummaryDtos,
} from './projectTask.js';

function isoDate(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function runDtoBase(run: CoreRun): Omit<RunDetail, 'status'> & { status: CoreRun['status'] } {
  return {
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
  };
}

export function toRunDetailDto(run: CoreRun): RunDetail {
  return RunDetailSchema.parse(runDtoBase(run));
}

export function toRunDetailDtos(runs: CoreRun[]): RunDetail[] {
  return runs.map(toRunDetailDto);
}

export function toPendingRunDto(run: CoreRun): PendingRun {
  return PendingRunSchema.parse(runDtoBase(run));
}

export function toPendingRunDtos(runs: CoreRun[]): PendingRun[] {
  return runs.map(toPendingRunDto);
}

export function toWorkItemDto(workItem: CoreRunWorkItem, projectId: string): WorkItem {
  return WorkItemSchema.parse({
    run: toRunDetailDto(workItem.run),
    task: toProjectTaskDto({ id: projectId }, workItem.task),
    workflowConfig: workItem.workflowConfig,
    agentProfileSnapshot: workItem.agentProfileSnapshot,
    contextDocs: toContextDocDtos(workItem.contextDocs),
    contextEvidence: workItem.contextEvidence,
    documentation: workItem.documentation,
    comments: toCommentDtos(workItem.comments),
    conversation: toCommentDtos(workItem.conversation),
    previousRuns: toTaskRunSummaryDtos(workItem.previousRuns),
  });
}
