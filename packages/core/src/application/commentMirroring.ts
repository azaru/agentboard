import type pg from 'pg';
import type {
  Comment,
  CommentMirrorJob,
  Db,
  Task,
} from '../types.js';
import { addComment } from '../comments.js';
import { withTransaction } from '../db.js';
import { NotFoundError } from '../errors.js';
import { enqueueCommentMirrorJob } from '../commentMirrorJobs.js';
import { getProjectTask, type ProjectTaskRef } from './taskUseCases.js';

export interface CommentMirrorPlanInput {
  task: Task;
  comment: Comment;
  author: string;
  body: string;
  commentPlanners: CommentMirrorPlanner[];
}

export interface CommentMirrorPlanner {
  provider: string;
  canMirror(input: { task: Task; author: string }): Promise<boolean> | boolean;
}

export interface AddTaskCommentResult {
  comment: Comment | null;
  task: Task;
  mirrorJobs: CommentMirrorJob[];
}

export async function enqueueCommentMirrorJobsForComment(
  db: Db,
  input: CommentMirrorPlanInput
): Promise<CommentMirrorJob[]> {
  const jobs: CommentMirrorJob[] = [];
  for (const planner of input.commentPlanners) {
    if (!(await planner.canMirror({ task: input.task, author: input.author }))) continue;
    jobs.push(await enqueueCommentMirrorJob(db, {
      provider: planner.provider,
      taskId: input.task.id,
      commentId: input.comment.id,
      author: input.author,
      body: input.body,
    }));
  }
  return jobs;
}

async function addTaskCommentInTransaction(
  tx: pg.PoolClient,
  input: ProjectTaskRef & {
    author: string;
    body: string;
    externalId?: string;
    commentPlanners: CommentMirrorPlanner[];
  }
): Promise<AddTaskCommentResult> {
  const task = await getProjectTask(tx, input);
  if (!task) throw new NotFoundError(`Task '${input.taskKey}' not found in project '${input.projectId}'`);

  const comment = await addComment(tx, input, {
    author: input.author,
    body: input.body,
    externalId: input.externalId,
  });
  if (comment === null) return { comment: null, task, mirrorJobs: [] };

  const mirrorJobs = await enqueueCommentMirrorJobsForComment(tx, {
    task,
    comment,
    author: input.author,
    body: input.body,
    commentPlanners: input.commentPlanners,
  });
  return { comment, task, mirrorJobs };
}

export async function addTaskCommentAndQueueMirrors(
  db: Db,
  input: ProjectTaskRef & {
    author: string;
    body: string;
    externalId?: string;
    commentPlanners: CommentMirrorPlanner[];
  }
): Promise<AddTaskCommentResult> {
  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, (tx) => addTaskCommentInTransaction(tx, input));
  }
  return addTaskCommentInTransaction(db as pg.PoolClient, input);
}
