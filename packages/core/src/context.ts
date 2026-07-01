import type { Db, ContextDoc } from './types.js';
import { ConflictError, NotFoundError } from './errors.js';
import { appendEvent } from './events.js';
import type { ProjectTaskRef } from './application/taskUseCases.js';
import {
  queryProjectTaskRow,
  rowToTask,
} from './infra/pg/taskRows.js';

const VERSION_INSERT_ATTEMPTS = 5;

function rowToContextDoc(row: {
  name: string;
  version: number;
  content: string;
  created_by: string;
  created_at: Date;
}): ContextDoc {
  return {
    name: row.name,
    version: row.version,
    content: row.content,
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

export async function attachContext(
  db: Db,
  taskLookup: ProjectTaskRef,
  doc: { name: string; content: string; createdBy: string }
): Promise<ContextDoc> {
  const task = await requireTask(db, taskLookup);

  for (let attempt = 0; attempt < VERSION_INSERT_ATTEMPTS; attempt++) {
    const versionRes = await db.query<{ max: number | null }>(
      'SELECT MAX(version) as max FROM context_docs WHERE task_id = $1 AND name = $2',
      [task.id, doc.name]
    );
    const nextVersion = (versionRes.rows[0]!.max ?? 0) + 1;

    try {
      const res = await db.query<{
        name: string; version: number; content: string; created_by: string; created_at: Date;
      }>(
        `INSERT INTO context_docs (task_id, name, version, content, created_by)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING name, version, content, created_by, created_at`,
        [task.id, doc.name, nextVersion, doc.content, doc.createdBy]
      );

      await appendEvent(db, {
        type: 'context.attached',
        projectId: task.projectId,
        taskId: task.id,
        actor: doc.createdBy,
        payload: { name: doc.name, version: nextVersion },
      });

      return rowToContextDoc(res.rows[0]!);
    } catch (err: unknown) {
      if (!isUniqueViolation(err)) throw err;
    }
  }

  throw new ConflictError(`Could not attach context '${doc.name}' after concurrent version conflicts`);
}

export async function getContext(db: Db, taskLookup: ProjectTaskRef): Promise<ContextDoc[]> {
  const task = await requireTask(db, taskLookup);

  // Latest version per name
  const res = await db.query<{
    name: string; version: number; content: string; created_by: string; created_at: Date;
  }>(
    `SELECT DISTINCT ON (name) name, version, content, created_by, created_at
     FROM context_docs
     WHERE task_id = $1
     ORDER BY name, version DESC`,
    [task.id]
  );

  return res.rows.map(rowToContextDoc);
}

async function requireTask(db: Db, taskLookup: ProjectTaskRef) {
  const row = await queryProjectTaskRow(db, taskLookup);
  if (!row) throw new NotFoundError(taskNotFoundMessage(taskLookup));
  return rowToTask(row);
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
