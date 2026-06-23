import type pg from 'pg';
import type { Db, Comment } from './types.js';
import { NotFoundError } from './errors.js';
import { appendEvent } from './events.js';
import { onCommentAdded } from './policy.js';
import { withTransaction } from './db.js';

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
  taskKey: string,
  c: { author: string; body: string; externalId?: string }
): Promise<Comment | null> {
  const taskRes = await tx.query<{ id: string; project_id: string; key: string; title: string;
    description: string; state: string; external_provider: string | null; external_id: string | null;
    external_deleted_at: Date | null; claimed_by: string | null; lease_expires_at: Date | null; created_at: Date; updated_at: Date }>(
    'SELECT * FROM tasks WHERE key = $1',
    [taskKey]
  );
  if (taskRes.rows.length === 0) throw new NotFoundError(`Task '${taskKey}' not found`);
  const taskRow = taskRes.rows[0]!;

  try {
    const res = await tx.query<{
      id: string; task_id: string; author: string; body: string;
      external_id: string | null; created_at: Date;
    }>(
      `INSERT INTO comments (task_id, author, body, external_id)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [taskRow.id, c.author, c.body, c.externalId ?? null]
    );
    const comment = rowToComment(res.rows[0]!);

    const event = await appendEvent(tx, {
      type: 'comment.added',
      projectId: taskRow.project_id,
      taskId: taskRow.id,
      actor: c.author,
      payload: { author: c.author, externalId: c.externalId ?? null },
    });

    // Trigger waiting_on_human resume policy
    const task = {
      id: taskRow.id,
      projectId: taskRow.project_id,
      key: taskRow.key,
      title: taskRow.title,
      description: taskRow.description,
      state: taskRow.state,
      externalProvider: taskRow.external_provider,
      externalId: taskRow.external_id,
      externalDeletedAt: taskRow.external_deleted_at,
      claimedBy: taskRow.claimed_by,
      leaseExpiresAt: taskRow.lease_expires_at,
      createdAt: taskRow.created_at,
      updatedAt: taskRow.updated_at,
    };
    await onCommentAdded(tx, task, String(event.id));

    return comment;
  } catch (err: unknown) {
    if (isUniqueViolation(err)) return null;
    throw err;
  }
}

export async function addComment(
  db: Db,
  taskKey: string,
  c: { author: string; body: string; externalId?: string }
): Promise<Comment | null> {
  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, (tx) => doAddComment(tx, taskKey, c));
  }
  return doAddComment(db as pg.PoolClient, taskKey, c);
}

export async function listComments(db: Db, taskKey: string): Promise<Comment[]> {
  const taskRes = await db.query<{ id: string }>(
    'SELECT id FROM tasks WHERE key = $1',
    [taskKey]
  );
  if (taskRes.rows.length === 0) throw new NotFoundError(`Task '${taskKey}' not found`);
  const taskId = taskRes.rows[0]!.id;

  const res = await db.query<{
    id: string; task_id: string; author: string; body: string;
    external_id: string | null; created_at: Date;
  }>(
    'SELECT * FROM comments WHERE task_id = $1 ORDER BY created_at',
    [taskId]
  );

  return res.rows.map(rowToComment);
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: string }).code === '23505'
  );
}
