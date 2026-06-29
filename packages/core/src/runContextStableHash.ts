import { createHash } from 'node:crypto';
import type { AgentProfileSnapshot, ContextDoc, Db, Task } from './types.js';

export type StableContextSourceState = {
  documentation: unknown;
  decisions: unknown;
  documentationSync: unknown;
};

export type StableContextHashInput = {
  task: Pick<Task, 'title' | 'description' | 'state'>;
  contextDocs: ContextDoc[];
  sourceKeys: string[];
  decisionAreas: string[];
  workflowConfig: unknown;
  agentProfileSnapshot: AgentProfileSnapshot | Record<string, unknown>;
  sourceState: StableContextSourceState;
};

export function stableWorkflowConfig(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'resume_from') continue;
    if (key === 'clarification_thread_id') continue;
    result[key] = stableWorkflowConfig(child);
  }
  return result;
}

export function stableContextHash(input: StableContextHashInput): string {
  return hashStableJson({
    task: input.task,
    contextDocs: input.contextDocs.map(doc => ({
      name: doc.name,
      version: doc.version,
      content: doc.content,
      createdBy: doc.createdBy,
    })).sort((a, b) => a.name.localeCompare(b.name)),
    sourceKeys: [...new Set(input.sourceKeys)].sort(),
    decisionAreas: [...new Set(input.decisionAreas)].sort(),
    workflowConfig: stableWorkflowConfig(input.workflowConfig),
    agentProfileSnapshot: input.agentProfileSnapshot,
    sourceState: input.sourceState,
  });
}

export async function loadStableContextSourceState(
  db: Db,
  projectId: string,
): Promise<StableContextSourceState> {
  const res = await db.query<StableContextSourceState>(
    `SELECT
       COALESCE((
         SELECT jsonb_agg(row_to_json(d) ORDER BY d.id)
         FROM (
           SELECT id, version_number, source_updated_at, updated_at, md5(body_markdown) AS body_hash
           FROM documentation_documents
           WHERE project_id = $1 AND deleted_at IS NULL
         ) d
       ), '[]'::jsonb) AS documentation,
       COALESCE((
         SELECT jsonb_agg(row_to_json(dd) ORDER BY dd.id)
         FROM (
           SELECT id, key, status, area_keys, source_version_number, source_updated_at,
                  content_hash, updated_at
           FROM design_decisions
           WHERE project_id = $1 AND deleted_at IS NULL
         ) dd
       ), '[]'::jsonb) AS decisions,
       COALESCE((
         SELECT jsonb_agg(row_to_json(ds) ORDER BY ds.integration_id)
         FROM (
           SELECT s.integration_id, s.cursor, s.last_synced_at, s.last_source_updated_at, s.updated_at
           FROM documentation_sync_state s
           JOIN project_integrations i ON i.id = s.integration_id
           WHERE i.project_id = $1
         ) ds
       ), '[]'::jsonb) AS "documentationSync"`,
    [projectId],
  );
  return res.rows[0] ?? {
    documentation: [],
    decisions: [],
    documentationSync: [],
  };
}

function hashStableJson(value: unknown): string {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

function stableStringify(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${stableStringify(child)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
