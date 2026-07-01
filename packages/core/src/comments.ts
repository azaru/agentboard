import type pg from 'pg';
import type { Db, Comment } from './types.js';
import { NotFoundError } from './errors.js';
import { appendEvent } from './events.js';
import { maybeResumeClarificationFromComment } from './policy.js';
import { withTransaction } from './db.js';
import type { ProjectTaskRef } from './application/taskUseCases.js';
import {
  queryProjectTaskRow,
  rowToTask,
} from './infra/pg/taskRows.js';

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
  const task = await requireTask(tx, taskLookup);

  const res = await tx.query<{
    id: string; task_id: string; author: string; body: string;
    external_id: string | null; created_at: Date;
  }>(
    `INSERT INTO comments (task_id, author, body, external_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT DO NOTHING
     RETURNING *`,
    [task.id, c.author, c.body, c.externalId ?? null]
  );
  const row = res.rows[0];
  if (!row) return null;
  const comment = rowToComment(row);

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
  const task = await requireTask(db, taskLookup);

  const res = await db.query<{
    id: string; task_id: string; author: string; body: string;
    external_id: string | null; created_at: Date;
  }>(
    'SELECT * FROM comments WHERE task_id = $1 ORDER BY created_at',
    [task.id]
  );

  return res.rows.map(rowToComment);
}

async function requireTask(db: Db, taskLookup: ProjectTaskRef) {
  const row = await queryProjectTaskRow(db, taskLookup);
  if (!row) throw new NotFoundError(taskNotFoundMessage(taskLookup));
  return rowToTask(row);
}

function taskNotFoundMessage(taskLookup: ProjectTaskRef): string {
  return `Task '${taskLookup.taskKey}' not found in project '${taskLookup.projectId}'`;
}
