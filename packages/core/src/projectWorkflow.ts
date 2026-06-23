import type pg from 'pg';
import type { Db } from './types.js';
import type { BoardConfig } from './config.js';
import { parseConfig } from './config.js';
import { ValidationError, MigrationNeededError, NotFoundError } from './errors.js';
import { appendEvent } from './events.js';
import { withTransaction } from './db.js';
import { getProject } from './projects.js';

export interface ProjectWorkflow {
  projectId: string;
  config: BoardConfig;
  configYaml: string;
  nextTaskSeq: number;
}

function rowToWorkflow(row: {
  project_id: string;
  config: object;
  config_yaml: string;
  next_task_seq: number;
}): ProjectWorkflow {
  return {
    projectId: row.project_id,
    config: row.config as BoardConfig,
    configYaml: row.config_yaml,
    nextTaskSeq: row.next_task_seq,
  };
}

export async function getProjectWorkflow(
  db: Db,
  projectIdOrSlug: string
): Promise<ProjectWorkflow | null> {
  const project = await getProject(db, projectIdOrSlug);
  if (!project) return null;
  const res = await db.query<{
    project_id: string;
    config: object;
    config_yaml: string;
    next_task_seq: number;
  }>(
    'SELECT project_id, config, config_yaml, next_task_seq FROM project_workflow WHERE project_id = $1',
    [project.id]
  );
  if (res.rows.length === 0) return null;
  return rowToWorkflow(res.rows[0]!);
}

// Re-apply a workflow definition to a project, migrating tasks out of any state
// that the new config removes. Replaces the board-era applyBoardConfig.
export async function applyProjectConfig(
  db: Db,
  projectIdOrSlug: string,
  yamlSource: string,
  migrate?: Record<string, string>
): Promise<{ workflow: ProjectWorkflow; warnings: string[] }> {
  const result = parseConfig(yamlSource);
  if (!result.valid || !result.config) {
    throw new ValidationError('Invalid project config', result.errors);
  }
  const config = result.config;

  const doApply = async (tx: pg.PoolClient): Promise<{ workflow: ProjectWorkflow; warnings: string[] }> => {
    const project = await getProject(tx, projectIdOrSlug);
    if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);
    const projectId = project.id;

    // Get states that currently hold tasks
    const taskCountRes = await tx.query<{ state: string; count: string }>(
      `SELECT state, COUNT(*) as count FROM tasks WHERE project_id = $1 GROUP BY state`,
      [projectId]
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
      for (const [, toState] of Object.entries(migrate)) {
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
          `UPDATE tasks SET state = $1, updated_at = now() WHERE project_id = $2 AND state = $3 RETURNING id, state`,
          [toState, projectId, fromState]
        );
        // Emit task.state_changed per task (but no trigger policy)
        for (const taskRow of taskRows.rows) {
          await appendEvent(tx, {
            type: 'task.state_changed',
            projectId,
            taskId: taskRow.id,
            actor: 'system',
            payload: { from: fromState, to: toState, migration: true },
          });
        }
      }
    }

    const updated = await tx.query<{
      project_id: string;
      config: object;
      config_yaml: string;
      next_task_seq: number;
    }>(
      `UPDATE project_workflow SET config = $1, config_yaml = $2, updated_at = now()
       WHERE project_id = $3
       RETURNING project_id, config, config_yaml, next_task_seq`,
      [JSON.stringify(config), yamlSource, projectId]
    );

    await appendEvent(tx, {
      type: 'project.config_applied',
      projectId,
      actor: 'system',
      payload: { name: config.name },
    });

    return { workflow: rowToWorkflow(updated.rows[0]!), warnings: result.warnings };
  };

  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, doApply);
  }
  return doApply(db as pg.PoolClient);
}
