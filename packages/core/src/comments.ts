import type pg from 'pg';
import type { Db, Comment } from './types.js';
import { NotFoundError } from './errors.js';
import { appendEvent } from './events.js';
import { maybeResumeClarificationFromComment } from './policy.js';
import { withTransaction } from './db.js';
import { getProjectTask, type ProjectTaskRef } from './tasks.js';

function rowToComment(row: {
  id: string;
  task_id: string;
  author: string;
  body: string;
  external_id: string | null;
  created_at: Date;
}): Comment {
  return {
    id: row.id,
    taskId: row.task_id,
    author: row.author,
    body: row.body,
    externalId: row.external_id,
    createdAt: row.created_at,
  };
}

async function doAddComment(
  tx: pg.PoolClient,
  taskLookup: ProjectTaskRef,
  c: { author: string; body: string; externalId?: string }
): Promise<Comment | null> {
  const task = await getProjectTask(tx, taskLookup);
  if (!task) throw new NotFoundError(taskNotFoundMessage(taskLookup));

  try {
    const res = await tx.query<{
      id: string; task_id: string; author: string; body: string;
      external_id: string | null; created_at: Date;
    }>(
      `INSERT INTO comments (task_id, author, body, external_id)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [task.id, c.author, c.body, c.externalId ?? null]
    );
    const comment = rowToComment(res.rows[0]!);

    const event = await appendEvent(tx, {
      type: 'comment.added',
      projectId: task.projectId,
      taskId: task.id,
      actor: c.author,
      payload: { author: c.author, externalId: c.externalId ?? null },
    });

    // Trigger waiting_on_human resume policy
    await maybeResumeClarificationFromComment(tx, task, {
      id: comment.id,
      eventId: String(event.id),
      author: c.author,
      body: c.body,
      externalId: c.externalId ?? null,
    });

    return comment;
  } catch (err: unknown) {
    if (isUniqueViolation(err)) return null;
    throw err;
  }
}

export async function addComment(
  db: Db,
  taskLookup: ProjectTaskRef,
  c: { author: string; body: string; externalId?: string }
): Promise<Comment | null> {
  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, (tx) => doAddComment(tx, taskLookup, c));
  }
  return doAddComment(db as pg.PoolClient, taskLookup, c);
}

export async function listComments(db: Db, taskLookup: ProjectTaskRef): Promise<Comment[]> {
  const task = await getProjectTask(db, taskLookup);
  if (!task) throw new NotFoundError(taskNotFoundMessage(taskLookup));

  const res = await db.query<{
    id: string; task_id: string; author: string; body: string;
    external_id: string | null; created_at: Date;
  }>(
    'SELECT * FROM comments WHERE task_id = $1 ORDER BY created_at',
    [task.id]
  );

  return res.rows.map(rowToComment);
}

function taskNotFoundMessage(taskLookup: ProjectTaskRef): string {
  return `Task '${taskLookup.taskKey}' not found in project '${taskLookup.projectId}'`;
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: string }).code === '23505'
  );
}
