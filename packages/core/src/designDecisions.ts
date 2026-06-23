import type {
  Db,
  DesignDecision,
  DesignDecisionStatus,
  DesignDecisionType,
} from './types.js';
import { NotFoundError, ValidationError } from './errors.js';
import { appendEvent } from './events.js';

export const DECISION_STATUSES: DesignDecisionStatus[] = ['proposed', 'accepted', 'superseded', 'deprecated'];
export const DECISION_TYPES: DesignDecisionType[] = ['product', 'architecture', 'workflow', 'adapter', 'security', 'operations'];

type DesignDecisionRow = {
  id: string;
  project_id: string;
  integration_id: string | null;
  external_id: string | null;
  key: string;
  title: string;
  status: string;
  decision_type: string;
  area_keys: unknown;
  context: string;
  decision: string;
  consequences: string;
  constraints: string;
  supersedes_key: string | null;
  source_links: unknown;
  confluence_publish_key: string | null;
  source_url: string | null;
  source_version_number: number | null;
  source_updated_at: Date | null;
  last_synced_at: Date | null;
  content_hash: string | null;
  deleted_at: Date | null;
  decided_at: Date | null;
  last_verified_at: Date | null;
  created_by: string;
  updated_by: string;
  created_at: Date;
  updated_at: Date;
};

export interface DesignDecisionInput {
  key: string;
  title: string;
  status?: DesignDecisionStatus;
  decisionType: DesignDecisionType;
  areaKeys?: string[];
  context?: string;
  decision?: string;
  consequences?: string;
  constraints?: string;
  supersedesKey?: string | null;
  sourceLinks?: string[];
  confluencePublishKey?: string | null;
  decidedAt?: Date | string | null;
  lastVerifiedAt?: Date | string | null;
  actor?: string;
}

export interface DesignDecisionUpdate {
  key?: string;
  title?: string;
  status?: DesignDecisionStatus;
  decisionType?: DesignDecisionType;
  areaKeys?: string[];
  context?: string;
  decision?: string;
  consequences?: string;
  constraints?: string;
  supersedesKey?: string | null;
  sourceLinks?: string[];
  confluencePublishKey?: string | null;
  decidedAt?: Date | string | null;
  lastVerifiedAt?: Date | string | null;
  actor?: string;
}

export interface SyncedDesignDecisionInput {
  projectId: string;
  integrationId: string;
  externalId: string;
  key: string;
  title: string;
  status: DesignDecisionStatus;
  decisionType: DesignDecisionType;
  areaKeys: string[];
  context?: string;
  decision?: string;
  consequences?: string;
  constraints?: string;
  supersedesKey?: string | null;
  sourceUrl?: string | null;
  sourceVersionNumber?: number | null;
  sourceUpdatedAt?: Date | string | null;
  contentHash: string;
  actor?: string;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
}

function normalizeStringArray(values: string[] | undefined): string[] {
  return [...new Set((values ?? []).map(value => value.trim()).filter(Boolean))];
}

function validateStatus(status: string): asserts status is DesignDecisionStatus {
  if (!DECISION_STATUSES.includes(status as DesignDecisionStatus)) {
    throw new ValidationError(`Invalid design decision status '${status}'`, [`Invalid status '${status}'`]);
  }
}

function validateType(type: string): asserts type is DesignDecisionType {
  if (!DECISION_TYPES.includes(type as DesignDecisionType)) {
    throw new ValidationError(`Invalid design decision type '${type}'`, [`Invalid decision_type '${type}'`]);
  }
}

function rowToDecision(row: DesignDecisionRow): DesignDecision {
  return {
    id: row.id,
    projectId: row.project_id,
    integrationId: row.integration_id,
    externalId: row.external_id,
    key: row.key,
    title: row.title,
    status: row.status as DesignDecisionStatus,
    decisionType: row.decision_type as DesignDecisionType,
    areaKeys: stringArray(row.area_keys),
    context: row.context,
    decision: row.decision,
    consequences: row.consequences,
    constraints: row.constraints,
    supersedesKey: row.supersedes_key,
    sourceLinks: stringArray(row.source_links),
    confluencePublishKey: row.confluence_publish_key,
    sourceUrl: row.source_url,
    sourceVersionNumber: row.source_version_number,
    sourceUpdatedAt: row.source_updated_at,
    lastSyncedAt: row.last_synced_at,
    contentHash: row.content_hash,
    deletedAt: row.deleted_at,
    decidedAt: row.decided_at,
    lastVerifiedAt: row.last_verified_at,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function getProjectId(db: Db, projectIdOrSlug: string): Promise<string> {
  const res = await db.query<{ id: string }>(
    'SELECT id FROM projects WHERE id::text = $1 OR slug = $1',
    [projectIdOrSlug]
  );
  if (res.rows.length === 0) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);
  return res.rows[0]!.id;
}

export async function createDesignDecision(
  db: Db,
  projectIdOrSlug: string,
  input: DesignDecisionInput
): Promise<DesignDecision> {
  if (!input.key.trim()) throw new ValidationError('key is required', ['key is required']);
  if (!input.title.trim()) throw new ValidationError('title is required', ['title is required']);
  validateType(input.decisionType);
  if (input.status) validateStatus(input.status);

  const projectId = await getProjectId(db, projectIdOrSlug);
  const status = input.status ?? 'proposed';
  const res = await db.query<DesignDecisionRow>(
    `INSERT INTO design_decisions (
       project_id, key, title, status, decision_type, area_keys, context, decision,
       consequences, constraints, supersedes_key, source_links, confluence_publish_key,
       decided_at, last_verified_at, created_by, updated_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $16)
     RETURNING *`,
    [
      projectId,
      input.key.trim(),
      input.title.trim(),
      status,
      input.decisionType,
      JSON.stringify(normalizeStringArray(input.areaKeys)),
      input.context ?? '',
      input.decision ?? '',
      input.consequences ?? '',
      input.constraints ?? '',
      input.supersedesKey ?? null,
      JSON.stringify(normalizeStringArray(input.sourceLinks)),
      input.confluencePublishKey ?? null,
      input.decidedAt ?? (status === 'accepted' ? new Date() : null),
      input.lastVerifiedAt ?? null,
      input.actor ?? 'system',
    ]
  );
  const decision = rowToDecision(res.rows[0]!);
  await appendEvent(db, {
    type: status === 'accepted' ? 'decision.accepted' : 'decision.created',
    actor: input.actor ?? 'system',
    payload: { projectId, key: decision.key, status: decision.status, areaKeys: decision.areaKeys },
  });
  return decision;
}

export async function upsertSyncedDesignDecision(
  db: Db,
  input: SyncedDesignDecisionInput
): Promise<DesignDecision> {
  if (!input.externalId.trim()) throw new ValidationError('externalId is required', ['externalId is required']);
  if (!input.key.trim()) throw new ValidationError('key is required', ['key is required']);
  if (!input.title.trim()) throw new ValidationError('title is required', ['title is required']);
  validateStatus(input.status);
  validateType(input.decisionType);

  const actor = input.actor ?? 'confluence-sync';
  const sourceLinks = input.sourceUrl ? [input.sourceUrl] : [];
  const res = await db.query<DesignDecisionRow>(
    `INSERT INTO design_decisions (
       project_id, integration_id, external_id, key, title, status, decision_type,
       area_keys, context, decision, consequences, constraints, supersedes_key,
       source_links, source_url, source_version_number, source_updated_at,
       last_synced_at, content_hash, deleted_at, decided_at, last_verified_at,
       created_by, updated_by
     )
     VALUES (
       $1, $2, $3, $4, $5, $6, $7,
       $8, $9, $10, $11, $12, $13,
       $14, $15, $16, $17,
       now(), $18, NULL, $19, now(),
       $20, $20
     )
     ON CONFLICT (integration_id, external_id)
       WHERE integration_id IS NOT NULL AND external_id IS NOT NULL
     DO UPDATE
       SET project_id = EXCLUDED.project_id,
           key = EXCLUDED.key,
           title = EXCLUDED.title,
           status = EXCLUDED.status,
           decision_type = EXCLUDED.decision_type,
           area_keys = EXCLUDED.area_keys,
           context = EXCLUDED.context,
           decision = EXCLUDED.decision,
           consequences = EXCLUDED.consequences,
           constraints = EXCLUDED.constraints,
           supersedes_key = EXCLUDED.supersedes_key,
           source_links = EXCLUDED.source_links,
           source_url = EXCLUDED.source_url,
           source_version_number = EXCLUDED.source_version_number,
           source_updated_at = EXCLUDED.source_updated_at,
           last_synced_at = now(),
           content_hash = EXCLUDED.content_hash,
           deleted_at = NULL,
           decided_at = CASE
             WHEN EXCLUDED.status = 'accepted' AND design_decisions.decided_at IS NULL THEN EXCLUDED.decided_at
             ELSE design_decisions.decided_at
           END,
           last_verified_at = now(),
           updated_by = EXCLUDED.updated_by,
           updated_at = now()
     RETURNING *`,
    [
      input.projectId,
      input.integrationId,
      input.externalId,
      input.key.trim(),
      input.title.trim(),
      input.status,
      input.decisionType,
      JSON.stringify(normalizeStringArray(input.areaKeys)),
      input.context ?? '',
      input.decision ?? '',
      input.consequences ?? '',
      input.constraints ?? '',
      input.supersedesKey ?? null,
      JSON.stringify(sourceLinks),
      input.sourceUrl ?? null,
      input.sourceVersionNumber ?? null,
      input.sourceUpdatedAt ?? null,
      input.contentHash,
      input.status === 'accepted' ? (input.sourceUpdatedAt ?? new Date()) : null,
      actor,
    ]
  );
  return rowToDecision(res.rows[0]!);
}

export async function markMissingSyncedDesignDecisionsDeleted(
  db: Db,
  integrationId: string,
  activeExternalIds: string[]
): Promise<number> {
  const res = await db.query<{ id: string }>(
    `UPDATE design_decisions
     SET deleted_at = now(),
         last_synced_at = now(),
         updated_at = now()
     WHERE integration_id = $1
       AND external_id IS NOT NULL
       AND deleted_at IS NULL
       AND NOT (external_id = ANY($2::text[]))
     RETURNING id`,
    [integrationId, activeExternalIds]
  );
  return res.rowCount ?? 0;
}

export async function listDesignDecisions(
  db: Db,
  projectIdOrSlug: string,
  filter: { query?: string; area?: string; status?: DesignDecisionStatus; limit?: number } = {}
): Promise<DesignDecision[]> {
  const projectId = await getProjectId(db, projectIdOrSlug);
  if (filter.status) validateStatus(filter.status);
  const conditions = ['project_id = $1', 'deleted_at IS NULL'];
  const params: unknown[] = [projectId];
  let idx = 2;

  if (filter.status) {
    conditions.push(`status = $${idx++}`);
    params.push(filter.status);
  }
  if (filter.area?.trim()) {
    conditions.push(`area_keys ? $${idx++}`);
    params.push(filter.area.trim());
  }
  const query = filter.query?.trim();
  if (query) {
    conditions.push(`search_vector @@ websearch_to_tsquery('english', $${idx++})`);
    params.push(query);
  }

  const limit = Math.min(Math.max(filter.limit ?? 50, 1), 100);
  const res = await db.query<DesignDecisionRow>(
    `SELECT *
     FROM design_decisions
     WHERE ${conditions.join(' AND ')}
     ORDER BY
       CASE status WHEN 'accepted' THEN 0 WHEN 'proposed' THEN 1 ELSE 2 END,
       updated_at DESC
     LIMIT ${limit}`,
    params
  );

  if (res.rows.length > 0 || !query) return res.rows.map(rowToDecision);

  const fallback = await db.query<DesignDecisionRow>(
    `SELECT *
     FROM design_decisions
     WHERE project_id = $1
       AND deleted_at IS NULL
       AND ($2::text IS NULL OR status = $2)
       AND ($3::text IS NULL OR area_keys ? $3)
       AND (
         title ILIKE ANY($4)
         OR key ILIKE ANY($4)
         OR context ILIKE ANY($4)
         OR decision ILIKE ANY($4)
         OR consequences ILIKE ANY($4)
       )
     ORDER BY updated_at DESC
     LIMIT $5`,
    [
      projectId,
      filter.status ?? null,
      filter.area?.trim() || null,
      query.split(/[^a-zA-Z0-9]+/).filter(term => term.length > 2).slice(0, 12).map(term => `%${term}%`),
      limit,
    ]
  );
  return fallback.rows.map(rowToDecision);
}

export async function getDesignDecision(
  db: Db,
  projectIdOrSlug: string,
  key: string
): Promise<DesignDecision | null> {
  const projectId = await getProjectId(db, projectIdOrSlug);
  const res = await db.query<DesignDecisionRow>(
    'SELECT * FROM design_decisions WHERE project_id = $1 AND key = $2 AND deleted_at IS NULL',
    [projectId, key]
  );
  return res.rows[0] ? rowToDecision(res.rows[0]) : null;
}

export async function updateDesignDecision(
  db: Db,
  projectIdOrSlug: string,
  key: string,
  input: DesignDecisionUpdate
): Promise<DesignDecision> {
  const projectId = await getProjectId(db, projectIdOrSlug);
  if (input.status) validateStatus(input.status);
  if (input.decisionType) validateType(input.decisionType);

  const current = await getDesignDecision(db, projectId, key);
  if (!current) throw new NotFoundError(`Design decision '${key}' not found`);

  const nextStatus = input.status ?? current.status;
  const res = await db.query<DesignDecisionRow>(
    `UPDATE design_decisions
     SET key = $3,
         title = $4,
         status = $5,
         decision_type = $6,
         area_keys = $7,
         context = $8,
         decision = $9,
         consequences = $10,
         constraints = $11,
         supersedes_key = $12,
         source_links = $13,
         confluence_publish_key = $14,
         decided_at = $15,
         last_verified_at = $16,
         updated_by = $17,
         updated_at = now()
     WHERE project_id = $1 AND key = $2
     RETURNING *`,
    [
      projectId,
      key,
      input.key?.trim() || current.key,
      input.title?.trim() || current.title,
      nextStatus,
      input.decisionType ?? current.decisionType,
      JSON.stringify(input.areaKeys !== undefined ? normalizeStringArray(input.areaKeys) : current.areaKeys),
      input.context ?? current.context,
      input.decision ?? current.decision,
      input.consequences ?? current.consequences,
      input.constraints ?? current.constraints,
      input.supersedesKey !== undefined ? input.supersedesKey : current.supersedesKey,
      JSON.stringify(input.sourceLinks !== undefined ? normalizeStringArray(input.sourceLinks) : current.sourceLinks),
      input.confluencePublishKey !== undefined ? input.confluencePublishKey : current.confluencePublishKey,
      input.decidedAt !== undefined
        ? input.decidedAt
        : (nextStatus === 'accepted' && !current.decidedAt ? new Date() : current.decidedAt),
      input.lastVerifiedAt !== undefined ? input.lastVerifiedAt : current.lastVerifiedAt,
      input.actor ?? 'system',
    ]
  );
  const decision = rowToDecision(res.rows[0]!);
  const type = input.status === 'accepted'
    ? 'decision.accepted'
    : input.status === 'superseded'
      ? 'decision.superseded'
      : 'decision.updated';
  await appendEvent(db, {
    type,
    actor: input.actor ?? 'system',
    payload: { projectId, key: decision.key, previousKey: key, status: decision.status, areaKeys: decision.areaKeys },
  });
  return decision;
}

export async function setDecisionConfluencePublishKey(
  db: Db,
  projectIdOrSlug: string,
  key: string,
  publishKey: string,
  actor = 'system'
): Promise<DesignDecision> {
  const decision = await updateDesignDecision(db, projectIdOrSlug, key, {
    confluencePublishKey: publishKey,
    lastVerifiedAt: new Date(),
    actor,
  });
  await appendEvent(db, {
    type: 'decision.published',
    actor,
    payload: { projectId: decision.projectId, key: decision.key, publishKey },
  });
  return decision;
}
