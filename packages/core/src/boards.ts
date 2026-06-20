import type pg from 'pg';
import type { Db, Board } from './types.js';
import { parseConfig } from './config.js';
import { ValidationError, MigrationNeededError } from './errors.js';
import { appendEvent } from './events.js';
import { withTransaction } from './db.js';
import { ensureDefaultProjectForBoard } from './projects.js';

function rowToBoard(row: {
  id: string;
  name: string;
  config: object;
  config_yaml: string;
}): Board {
  return {
    id: row.id,
    name: row.name,
    config: row.config as Board['config'],
    configYaml: row.config_yaml,
  };
}

export async function applyBoardConfig(
  db: Db,
  yamlSource: string,
  migrate?: Record<string, string>
): Promise<{ board: Board; warnings: string[] }> {
  const result = parseConfig(yamlSource);
  if (!result.valid || !result.config) {
    throw new ValidationError('Invalid board config', result.errors);
  }
  const config = result.config;

  // Determine if this is a pool (has connect method) or already a client
  const isPool = 'totalCount' in db;

  const doApply = async (tx: pg.PoolClient): Promise<{ board: Board; warnings: string[] }> => {
    // Check if board already exists
    const existing = await tx.query<{ id: string; name: string; config: object; config_yaml: string }>(
      'SELECT id, name, config, config_yaml FROM boards WHERE name = $1',
      [config.name]
    );

    if (existing.rows.length > 0) {
      const existingBoard = existing.rows[0]!;
      const boardId = existingBoard.id;

      // Get states that currently hold tasks
      const taskCountRes = await tx.query<{ state: string; count: string }>(
        `SELECT state, COUNT(*) as count FROM tasks WHERE board_id = $1 GROUP BY state`,
        [boardId]
      );

      const newStates = new Set(Object.keys(config.states));
      const orphaned: Record<string, number> = {};

      for (const row of taskCountRes.rows) {
        if (!newStates.has(row.state) && parseInt(row.count) > 0) {
          orphaned[row.state] = parseInt(row.count);
        }
      }

      if (Object.keys(orphaned).length > 0) {
        if (!migrate || Object.keys(migrate).length === 0) {
          throw new MigrationNeededError(
            'Some states with tasks are not present in the new config',
            orphaned
          );
        }
      }

      if (migrate && Object.keys(migrate).length > 0) {
        const orphanedStates = new Set(Object.keys(orphaned));

        for (const fromState of Object.keys(migrate)) {
          if (!orphanedStates.has(fromState)) {
            throw new ValidationError(
              `migrate source '${fromState}' does not match a removed state with tasks`,
              [`migrate source '${fromState}' does not match a removed state with tasks`]
            );
          }
        }

        for (const fromState of orphanedStates) {
          if (!(fromState in migrate)) {
            throw new ValidationError(
              `migrate source '${fromState}' is required`,
              [`migrate source '${fromState}' is required`]
            );
          }
        }

        // Validate migrate map
        for (const [fromState, toState] of Object.entries(migrate)) {
          if (!newStates.has(toState)) {
            throw new ValidationError(
              `migrate target '${toState}' is not in the new config`,
              [`migrate target '${toState}' is not a declared state`]
            );
          }
        }

        for (const [fromState, toState] of Object.entries(migrate)) {
          // Bulk-move tasks WITHOUT firing triggers
          const taskRows = await tx.query<{ id: string; state: string }>(
            `UPDATE tasks SET state = $1, updated_at = now() WHERE board_id = $2 AND state = $3 RETURNING id, state`,
            [toState, boardId, fromState]
          );
          // Emit task.state_changed per task (but no trigger policy)
          for (const taskRow of taskRows.rows) {
            await appendEvent(tx, {
              type: 'task.state_changed',
              boardId,
              taskId: taskRow.id,
              actor: 'system',
              payload: { from: fromState, to: toState, migration: true },
            });
          }
        }
      }

      // Update board
      const updated = await tx.query<{ id: string; name: string; config: object; config_yaml: string }>(
        `UPDATE boards SET config = $1, config_yaml = $2, updated_at = now()
         WHERE id = $3
         RETURNING id, name, config, config_yaml`,
        [JSON.stringify(config), yamlSource, boardId]
      );

      await appendEvent(tx, {
        type: 'board.config_applied',
        boardId,
        actor: 'system',
        payload: { name: config.name },
      });

      await ensureDefaultProjectForBoard(tx, boardId, config.name);

      return { board: rowToBoard(updated.rows[0]!), warnings: result.warnings };
    } else {
      // Insert new board
      const inserted = await tx.query<{ id: string; name: string; config: object; config_yaml: string }>(
        `INSERT INTO boards (name, config, config_yaml)
         VALUES ($1, $2, $3)
         RETURNING id, name, config, config_yaml`,
        [config.name, JSON.stringify(config), yamlSource]
      );

      await appendEvent(tx, {
        type: 'board.config_applied',
        boardId: inserted.rows[0]!.id,
        actor: 'system',
        payload: { name: config.name },
      });

      await ensureDefaultProjectForBoard(tx, inserted.rows[0]!.id, config.name);

      return { board: rowToBoard(inserted.rows[0]!), warnings: result.warnings };
    }
  };

  if (isPool) {
    return withTransaction(db as pg.Pool, doApply);
  } else {
    return doApply(db as pg.PoolClient);
  }
}

export async function getBoard(db: Db, name: string): Promise<Board | null> {
  const res = await db.query<{ id: string; name: string; config: object; config_yaml: string }>(
    'SELECT id, name, config, config_yaml FROM boards WHERE name = $1',
    [name]
  );
  if (res.rows.length === 0) return null;
  return rowToBoard(res.rows[0]!);
}

export async function listBoards(db: Db): Promise<Board[]> {
  const res = await db.query<{ id: string; name: string; config: object; config_yaml: string }>(
    'SELECT id, name, config, config_yaml FROM boards ORDER BY name'
  );
  return res.rows.map(rowToBoard);
}
