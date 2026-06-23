import type {
  Db,
  DesignDecision,
  DesignDecisionStatus,
  DesignDecisionType,
} from './types.js';
import { NotFoundError, ValidationError } from './errors.js';
import { appendEvent } from './events.js';

const DECISION_STATUSES: DesignDecisionStatus[] = ['proposed', 'accepted', 'superseded', 'deprecated'];
const DECISION_TYPES: DesignDecisionType[] = ['product', 'architecture', 'workflow', 'adapter', 'security', 'operations'];

type DesignDecisionRow = {
  id: string;
  project_id: string;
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

export async function listDesignDecisions(
  db: Db,
  projectIdOrSlug: string,
  filter: { query?: string; area?: string; status?: DesignDecisionStatus; limit?: number } = {}
): Promise<DesignDecision[]> {
  const projectId = await getProjectId(db, projectIdOrSlug);
  if (filter.status) validateStatus(filter.status);
  const conditions = ['project_id = $1'];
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
    'SELECT * FROM design_decisions WHERE project_id = $1 AND key = $2',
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
