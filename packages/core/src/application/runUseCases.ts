import type pg from 'pg';
import { addComment, listComments } from '../comments.js';
import { attachContext, getContext } from '../context.js';
import { withTransaction } from '../db.js';
import { NotFoundError } from '../errors.js';
import { finishRun, getRun, listRuns, startRun } from '../runs.js';
import { getTask } from '../tasks.js';
import { enqueueCommentMirrorJobsForComment } from './commentMirroring.js';
import { enqueueArtifactPublishJobs } from './publicationOutbox.js';
import type {
  AdapterArtifact,
  CapabilityAdapter,
} from '../adapters.js';
import type {
  Comment,
  CommentMirrorJob,
  ContextDoc,
  ContextEvidence,
  Db,
  Run,
  RunStatus,
  Task,
} from '../types.js';
import {
  documentationFromEvidence,
  gatherContextEvidence,
} from './contextOrchestrator.js';
import {
  contextPrepareSources,
  decisionCheckAreas,
  executeRunFinishedActions,
  recordWorkItemActions,
  workflowActionContextForTask,
} from './workflowActionEngine.js';

export interface RunWorkItem {
  run: Run;
  task: Task;
  workflowConfig: unknown;
  agentProfileSnapshot: unknown;
  contextDocs: ContextDoc[];
  contextEvidence: ContextEvidence[];
  documentation: Array<{
    id: string;
    title: string;
    url: string;
    spaceKey: string;
    score: number;
    content: string;
  }>;
  comments: Comment[];
  conversation: Comment[];
  previousRuns: Run[];
}

export interface RunListInput {
  status?: RunStatus;
  workflow?: string;
  taskKey?: string;
  projectId?: string | null;
  capabilities?: string[] | null;
  limit?: number;
}

export async function listRunItems(
  db: Db,
  input: RunListInput,
): Promise<Run[]> {
  return listRuns(db, input);
}

export async function getRunById(
  db: Db,
  input: { runId: string },
): Promise<Run> {
  const run = await getRun(db, input.runId);
  if (!run) throw new NotFoundError(`Run '${input.runId}' not found`);
  return run;
}

export async function startRunWork(
  db: Db,
  input: { runId: string; worker: string },
): Promise<Run> {
  return startRun(db, input.runId, input.worker);
}

export async function getRunWorkItem(
  db: Db,
  input: {
    runId: string;
    taskKey: string;
    projectId: string;
    actor: string;
    contextAdapters: CapabilityAdapter[];
  }
): Promise<RunWorkItem> {
  const run = await getRun(db, input.runId);
  if (!run) throw new NotFoundError(`Run '${input.runId}' not found`);
  const [task, contextDocs, comments, runs] = await Promise.all([
    getTask(db, input.taskKey),
    getContext(db, input.taskKey),
    listComments(db, input.taskKey),
    listRuns(db, { taskKey: input.taskKey, limit: 20 }),
  ]);
  if (!task) throw new NotFoundError(`Task '${input.taskKey}' not found`);
  const previousRuns = runs.filter(candidate => candidate.id !== run.id);
  const actionContext = await workflowActionContextForTask(db, task);
  const contextEvidence = await gatherContextEvidence({
    db,
    projectId: input.projectId,
    actor: input.actor,
    task,
    run,
    workflowConfig: run.workflowConfig,
    agentProfileSnapshot: run.agentProfileSnapshot,
    contextDocs,
    comments,
    previousRuns,
    contextAdapters: input.contextAdapters,
    extraSources: contextPrepareSources(actionContext.onEnterActions),
    decisionAreas: decisionCheckAreas(actionContext.onEnterActions),
  });
  await recordWorkItemActions(db, {
    projectId: input.projectId,
    task,
    run,
    actor: input.actor,
    actions: actionContext.onEnterActions,
  });
  return {
    run,
    task,
    workflowConfig: run.workflowConfig,
    agentProfileSnapshot: run.agentProfileSnapshot,
    contextDocs,
    contextEvidence,
    documentation: documentationFromEvidence(contextEvidence),
    comments,
    conversation: comments,
    previousRuns,
  };
}

export async function finishRunWorkItem(
  db: pg.Pool,
  input: {
    runId: string;
    taskKey: string;
    projectId: string;
    worker: string;
    status: 'succeeded' | 'failed' | 'waiting_on_human';
    output?: unknown;
    error?: string;
    artifacts: AdapterArtifact[];
    comments: Array<{ body: string }>;
    artifactAdapters: CapabilityAdapter[];
    commentAdapters: CapabilityAdapter[];
  }
): Promise<{
  result: Run;
  task: Task;
  publishJobs: Array<{ provider: string; integrationId: string }>;
  commentMirrorJobs: CommentMirrorJob[];
}> {
  const task = await getTask(db, input.taskKey);
  if (!task) throw new NotFoundError(`Task '${input.taskKey}' not found`);
  const actionContext = await workflowActionContextForTask(db, task);

  return withTransaction(db, async (tx) => {
    const runBeforeFinish = await getRun(tx, input.runId);
    if (!runBeforeFinish) throw new NotFoundError(`Run '${input.runId}' not found`);
    const actionResult = await executeRunFinishedActions(tx, {
      projectId: input.projectId,
      task,
      run: runBeforeFinish,
      actor: input.worker,
      status: input.status,
      artifacts: input.artifacts,
      comments: input.comments,
      actions: actionContext.onRunFinishedActions,
      artifactAdapters: input.artifactAdapters,
    });
    for (const artifact of input.artifacts) {
      await attachContext(tx, input.taskKey, {
        name: artifact.name,
        content: artifact.content,
        createdBy: input.worker,
      });
    }
    const commentMirrorJobs: CommentMirrorJob[] = [];
    for (const comment of input.comments) {
      const added = await addComment(tx, input.taskKey, {
        author: input.worker,
        body: comment.body,
      });
      if (added) {
        commentMirrorJobs.push(...await enqueueCommentMirrorJobsForComment(tx, {
          task,
          comment: added,
          author: input.worker,
          body: comment.body,
          commentAdapters: input.commentAdapters,
        }));
      }
    }
    const publishJobs: Array<{ provider: string; integrationId: string }> = [...actionResult.publishJobs];
    if (!actionResult.handledDocumentationPublish) {
      for (const adapter of input.artifactAdapters) {
        const artifactCapability = adapter.capabilities.artifacts;
        if (!artifactCapability?.planPublication) continue;
        const jobs = await enqueueArtifactPublishJobs(tx, {
          provider: adapter.provider,
          taskKey: input.taskKey,
          runId: input.runId,
          artifacts: input.artifacts,
          actor: input.worker,
          plan: planInput => artifactCapability.planPublication!({
            ...planInput,
            runId: input.runId,
            actor: input.worker,
          }),
        });
        publishJobs.push(...jobs.map(job => ({
          provider: adapter.provider,
          integrationId: job.integrationId,
        })));
      }
    }
    const result = await finishRun(tx, input.runId, {
      worker: input.worker,
      status: input.status,
      output: input.output,
      error: input.error,
    });
    return { result, task, publishJobs, commentMirrorJobs };
  });
}
