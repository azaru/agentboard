import type { Db } from '../../../types.js';
import { z } from 'zod';
import {
  CollaborativeEditProposalSchema,
  EvidenceReferenceSchema,
  type EvidenceReference,
  type JiraIssuePatch,
} from '@agentboard/contracts';
import { json, one, oneOrNull, parseJson } from './common.js';
import { rowToJiraWorkItem, type JiraWorkItem, type JiraWorkItemRow } from './jiraWorkItems.js';

const EvidenceArraySchema = z.array(EvidenceReferenceSchema).max(250);

export const COLLABORATIVE_EDIT_STAGES = ['business_refinement', 'technical_resolution'] as const;
export type CollaborativeEditStage = (typeof COLLABORATIVE_EDIT_STAGES)[number];

export const COLLABORATIVE_EDIT_STATUSES = [
  'queued',
  'agent_working',
  'needs_human',
  'draft_ready',
  'publishing',
  'completed',
  'failed',
] as const;
export type CollaborativeEditStatus = (typeof COLLABORATIVE_EDIT_STATUSES)[number];

export interface CollaborativeEditSessionRow {
  id: string;
  project_id: string;
  jira_work_item_id: string;
  stage: CollaborativeEditStage;
  status: CollaborativeEditStatus;
  base_jira_revision: string;
  base_jira_hash: string;
  current_jira_revision: string;
  current_jira_hash: string;
  proposed_patch: unknown | null;
  proposal_id: string | null;
  proposed_against_jira_revision: string | null;
  proposed_against_jira_hash: string | null;
  proposed_rationale: string | null;
  proposed_evidence: unknown;
  proposal_created_at: Date | null;
  start_idempotency_key: string;
  active_question_id: string | null;
  publication_job_id: string | null;
  publication_idempotency_key: string | null;
  publication_expected_revision: string | null;
  publication_expected_hash: string | null;
  publication_requested_at: Date | null;
  last_published_job_id: string | null;
  last_published_proposal_id: string | null;
  last_published_idempotency_key: string | null;
  last_published_expected_revision: string | null;
  last_published_expected_hash: string | null;
  last_published_requested_at: Date | null;
  last_publish_error: string | null;
  created_by: string;
  version: number | string;
  created_at: Date;
  updated_at: Date;
}

export interface CollaborativeEditSession {
  id: string;
  projectId: string;
  jiraWorkItemId: string;
  stage: CollaborativeEditStage;
  status: CollaborativeEditStatus;
  baseJiraRevision: string;
  baseJiraHash: string;
  currentJiraRevision: string;
  currentJiraHash: string;
  proposedPatch: Record<string, unknown> | null;
  proposalId: string | null;
  proposedAgainstJiraRevision: string | null;
  proposedAgainstJiraHash: string | null;
  proposedRationale: string | null;
  proposedEvidence: EvidenceReference[];
  proposalCreatedAt: Date | null;
  startIdempotencyKey: string;
  activeQuestionId: string | null;
  publication: {
    jobId: string;
    idempotencyKey: string;
    expectedRevision: string | null;
    expectedHash: string | null;
    requestedAt: Date | null;
  } | null;
  lastPublishedApproval: {
    proposalId: string;
    publication: {
      jobId: string;
      idempotencyKey: string;
      expectedBaseRevision: { revision: string; hash: string };
      requestedAt: Date;
    };
  } | null;
  lastPublishError: string | null;
  createdBy: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateCollaborativeEditSessionInput {
  projectId: string;
  jiraWorkItemId: string;
  stage: CollaborativeEditStage;
  baseJiraRevision: string;
  baseJiraHash: string;
  createdBy: string;
  startIdempotencyKey: string;
}

export interface InsertApplicationCollaborativeEditSessionInput {
  id: string;
  projectId: string;
  jiraWorkItemId: string;
  stage: CollaborativeEditStage;
  baseJiraRevision: string;
  baseJiraHash: string;
  createdBy: string;
  startIdempotencyKey: string;
}

export interface SaveApplicationCollaborativeEditSessionInput {
  projectId: string;
  sessionId: string;
  expectedVersion: number;
  status: CollaborativeEditStatus;
  baseJiraRevision: string;
  baseJiraHash: string;
  proposedPatch: Record<string, unknown> | null;
  proposalId: string | null;
  proposedAgainstJiraRevision: string | null;
  proposedAgainstJiraHash: string | null;
  proposedRationale: string | null;
  proposedEvidence: readonly EvidenceReference[];
  proposalCreatedAt: Date | null;
  activeQuestionId: string | null;
  publication: {
    jobId: string;
    idempotencyKey: string;
    expectedRevision: string;
    expectedHash: string;
    requestedAt: Date;
  } | null;
  lastPublishedApproval: {
    proposalId: string;
    publication: {
      jobId: string;
      idempotencyKey: string;
      expectedRevision: string;
      expectedHash: string;
      requestedAt: Date;
    };
  } | null;
  lastPublishError: string | null;
}

export interface CollaborativeEditSessionWithWorkItem {
  session: CollaborativeEditSession;
  workItem: JiraWorkItem;
}

type CollaborativeEditSessionJoinedRow = CollaborativeEditSessionRow & {
  work_item_id: JiraWorkItemRow['id'];
  work_item_project_id: JiraWorkItemRow['project_id'];
  work_item_integration_id: JiraWorkItemRow['integration_id'];
  work_item_provider: JiraWorkItemRow['provider'];
  work_item_site_url: JiraWorkItemRow['site_url'];
  work_item_project_key: JiraWorkItemRow['project_key'];
  work_item_external_id: JiraWorkItemRow['external_id'];
  work_item_external_key: JiraWorkItemRow['external_key'];
  work_item_browse_url: JiraWorkItemRow['browse_url'];
  work_item_revision: JiraWorkItemRow['revision'];
  work_item_revision_hash: JiraWorkItemRow['revision_hash'];
  work_item_last_seen_at: JiraWorkItemRow['last_seen_at'];
  work_item_created_at: JiraWorkItemRow['created_at'];
  work_item_updated_at: JiraWorkItemRow['updated_at'];
};

function splitJoinedRow(row: CollaborativeEditSessionJoinedRow): {
  session: CollaborativeEditSessionRow;
  workItem: JiraWorkItemRow;
} {
  return {
    session: row,
    workItem: {
      id: row.work_item_id,
      project_id: row.work_item_project_id,
      integration_id: row.work_item_integration_id,
      provider: row.work_item_provider,
      site_url: row.work_item_site_url,
      project_key: row.work_item_project_key,
      external_id: row.work_item_external_id,
      external_key: row.work_item_external_key,
      browse_url: row.work_item_browse_url,
      revision: row.work_item_revision,
      revision_hash: row.work_item_revision_hash,
      last_seen_at: row.work_item_last_seen_at,
      created_at: row.work_item_created_at,
      updated_at: row.work_item_updated_at,
    },
  };
}

function persistedString(value: string | null, name: string): string {
  if (value === null || value.trim().length === 0) {
    throw new Error(`Invalid persisted ${name}`);
  }
  return value;
}

function persistedDate(value: Date | null, name: string): Date {
  if (value === null || Number.isNaN(value.getTime())) {
    throw new Error(`Invalid persisted ${name}`);
  }
  return value;
}

function persistedOptionalGroup(values: readonly unknown[], name: string): boolean {
  const present = values.some(value => value !== null);
  if (present && values.some(value => value === null)) {
    throw new Error(`Invalid partially persisted ${name}`);
  }
  return present;
}

export function rowToCollaborativeEditSession(
  row: CollaborativeEditSessionRow,
): CollaborativeEditSession {
  const publicationPresent = persistedOptionalGroup([
    row.publication_job_id,
    row.publication_idempotency_key,
    row.publication_expected_revision,
    row.publication_expected_hash,
    row.publication_requested_at,
  ], `publication for collaborative-edit session '${row.id}'`);
  const lastPublishedPresent = persistedOptionalGroup([
    row.last_published_job_id,
    row.last_published_proposal_id,
    row.last_published_idempotency_key,
    row.last_published_expected_revision,
    row.last_published_expected_hash,
    row.last_published_requested_at,
  ], `last publication for collaborative-edit session '${row.id}'`);
  const proposal = row.proposed_patch === null
    ? null
    : parseJson(
      CollaborativeEditProposalSchema,
      {
        proposalId: row.proposal_id,
        baseRevision: {
          revision: row.proposed_against_jira_revision,
          hash: row.proposed_against_jira_hash,
        },
        patch: row.proposed_patch,
        ...(row.proposed_rationale === null ? {} : { rationale: row.proposed_rationale }),
        evidence: row.proposed_evidence,
        createdAt: row.proposal_created_at?.toISOString(),
      },
      'collaborative edit proposal',
    );
  return {
    id: row.id,
    projectId: row.project_id,
    jiraWorkItemId: row.jira_work_item_id,
    stage: row.stage,
    status: row.status,
    baseJiraRevision: row.base_jira_revision,
    baseJiraHash: row.base_jira_hash,
    currentJiraRevision: row.current_jira_revision,
    currentJiraHash: row.current_jira_hash,
    proposedPatch: proposal?.patch ?? null,
    proposalId: proposal?.proposalId ?? null,
    proposedAgainstJiraRevision: proposal?.baseRevision.revision ?? null,
    proposedAgainstJiraHash: proposal?.baseRevision.hash ?? null,
    proposedRationale: proposal?.rationale ?? null,
    proposedEvidence: proposal?.evidence ?? parseJson(EvidenceArraySchema, row.proposed_evidence, 'collaborative edit evidence'),
    proposalCreatedAt: row.proposal_created_at,
    startIdempotencyKey: row.start_idempotency_key,
    activeQuestionId: row.active_question_id,
    publication: !publicationPresent
      ? null
      : {
        jobId: persistedString(row.publication_job_id, 'publication job id'),
        idempotencyKey: persistedString(row.publication_idempotency_key, 'publication idempotency key'),
        expectedRevision: persistedString(row.publication_expected_revision, 'publication expected revision'),
        expectedHash: persistedString(row.publication_expected_hash, 'publication expected hash'),
        requestedAt: persistedDate(row.publication_requested_at, 'publication requestedAt'),
      },
    lastPublishedApproval: !lastPublishedPresent
      ? null
      : {
        proposalId: persistedString(row.last_published_proposal_id, 'last published proposal id'),
        publication: {
          jobId: persistedString(row.last_published_job_id, 'last published job id'),
          idempotencyKey: persistedString(row.last_published_idempotency_key, 'last published idempotency key'),
          expectedBaseRevision: {
            revision: persistedString(row.last_published_expected_revision, 'last published expected revision'),
            hash: persistedString(row.last_published_expected_hash, 'last published expected hash'),
          },
          requestedAt: persistedDate(row.last_published_requested_at, 'last published requestedAt'),
        },
      },
    lastPublishError: row.last_publish_error,
    createdBy: row.created_by,
    version: Number(row.version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function createCollaborativeEditSession(
  db: Db,
  input: CreateCollaborativeEditSessionInput,
): Promise<CollaborativeEditSession> {
  const result = await db.query<CollaborativeEditSessionRow>(
    `INSERT INTO collaborative_edit_sessions
       (project_id, jira_work_item_id, stage, status,
        base_jira_revision, base_jira_hash, current_jira_revision, current_jira_hash,
        start_idempotency_key, created_by)
     VALUES ($1, $2, $3, 'queued', $4, $5, $4, $5, $6, $7)
     ON CONFLICT (project_id, jira_work_item_id, stage, start_idempotency_key) DO UPDATE
       SET updated_at = collaborative_edit_sessions.updated_at
     RETURNING *`,
    [
      input.projectId,
      input.jiraWorkItemId,
      input.stage,
      input.baseJiraRevision,
      input.baseJiraHash,
      input.startIdempotencyKey,
      input.createdBy,
    ],
  );
  return rowToCollaborativeEditSession(one(result.rows, 'Collaborative edit session'));
}

export async function getCollaborativeEditSession(
  db: Db,
  projectId: string,
  sessionId: string,
): Promise<CollaborativeEditSession | null> {
  const result = await db.query<CollaborativeEditSessionRow>(
    `SELECT * FROM collaborative_edit_sessions
     WHERE project_id = $1 AND id = $2
     LIMIT 1`,
    [projectId, sessionId],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToCollaborativeEditSession(row) : null;
}

export async function findCollaborativeEditSessionByStartIdempotencyKey(
  db: Db,
  input: { projectId: string; jiraWorkItemId: string; stage: CollaborativeEditStage; idempotencyKey: string },
): Promise<CollaborativeEditSession | null> {
  const result = await db.query<CollaborativeEditSessionRow>(
    `SELECT * FROM collaborative_edit_sessions
     WHERE project_id = $1 AND jira_work_item_id = $2 AND stage = $3
       AND start_idempotency_key = $4
     LIMIT 1`,
    [input.projectId, input.jiraWorkItemId, input.stage, input.idempotencyKey],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToCollaborativeEditSession(row) : null;
}

export async function listCollaborativeEditSessions(
  db: Db,
  input: {
    projectId: string;
    stage?: CollaborativeEditStage;
    statuses?: readonly CollaborativeEditStatus[];
  },
): Promise<CollaborativeEditSession[]> {
  const params: unknown[] = [input.projectId];
  const where = ['project_id = $1'];
  if (input.stage !== undefined) {
    params.push(input.stage);
    where.push(`stage = $${params.length}`);
  }
  if (input.statuses && input.statuses.length > 0) {
    params.push(input.statuses);
    where.push(`status = ANY($${params.length}::text[])`);
  }
  const result = await db.query<CollaborativeEditSessionRow>(
    `SELECT * FROM collaborative_edit_sessions
     WHERE ${where.join(' AND ')}
     ORDER BY updated_at DESC, created_at DESC`,
    params,
  );
  return result.rows.map(rowToCollaborativeEditSession);
}

export async function transitionCollaborativeEditSession(
  db: Db,
  input: {
    projectId: string;
    sessionId: string;
    toStatus: CollaborativeEditStatus;
    expectedStatus?: CollaborativeEditStatus;
  },
): Promise<CollaborativeEditSession | null> {
  const params: unknown[] = [input.toStatus, input.projectId, input.sessionId];
  const expected = input.expectedStatus === undefined
    ? ''
    : ` AND status = $${params.push(input.expectedStatus)}`;
  const result = await db.query<CollaborativeEditSessionRow>(
    `UPDATE collaborative_edit_sessions
     SET status = $1, version = version + 1, updated_at = now()
     WHERE project_id = $2 AND id = $3${expected}
     RETURNING *`,
    params,
  );
  const row = oneOrNull(result.rows);
  return row ? rowToCollaborativeEditSession(row) : null;
}

export async function saveCollaborativeEditProposal(
  db: Db,
  input: {
    projectId: string;
    sessionId: string;
    patch: JiraIssuePatch;
    currentJiraRevision: string;
    currentJiraHash: string;
    proposedAgainstJiraRevision: string;
    proposedAgainstJiraHash: string;
    rationale?: string;
    evidence: readonly EvidenceReference[];
    proposalCreatedAt: Date;
    proposalId: string;
  },
): Promise<CollaborativeEditSession | null> {
  const proposal = parseJson(
    CollaborativeEditProposalSchema,
    {
      proposalId: input.proposalId,
      baseRevision: {
        revision: input.proposedAgainstJiraRevision,
        hash: input.proposedAgainstJiraHash,
      },
      patch: input.patch,
      ...(input.rationale === undefined ? {} : { rationale: input.rationale }),
      evidence: [...input.evidence],
      createdAt: input.proposalCreatedAt.toISOString(),
    },
    'collaborative edit proposal',
  );
  const result = await db.query<CollaborativeEditSessionRow>(
    `UPDATE collaborative_edit_sessions
     SET proposed_patch = $1,
         current_jira_revision = $2,
         current_jira_hash = $3,
         proposal_id = $4,
         proposed_against_jira_revision = $5,
         proposed_against_jira_hash = $6,
         proposed_rationale = $7,
         proposed_evidence = $8,
         proposal_created_at = $9,
         active_question_id = NULL,
         last_publish_error = NULL,
         status = 'draft_ready',
         version = version + 1,
         updated_at = now()
     WHERE project_id = $10 AND id = $11
       AND status = 'agent_working' AND proposed_patch IS NULL
     RETURNING *`,
    [
      json(proposal.patch),
      input.currentJiraRevision,
      input.currentJiraHash,
      proposal.proposalId,
      input.proposedAgainstJiraRevision,
      input.proposedAgainstJiraHash,
      proposal.rationale ?? null,
      json(proposal.evidence),
      input.proposalCreatedAt,
      input.projectId,
      input.sessionId,
    ],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToCollaborativeEditSession(row) : null;
}

export async function recordCollaborativeEditPublication(
  db: Db,
  input: {
    projectId: string;
    sessionId: string;
    publicationJobId: string;
    idempotencyKey: string;
    expectedRevision: string;
    expectedHash: string;
    requestedAt: Date;
  },
): Promise<CollaborativeEditSession | null> {
  const result = await db.query<CollaborativeEditSessionRow>(
    `UPDATE collaborative_edit_sessions
     SET status = 'publishing',
         publication_job_id = $1,
         publication_idempotency_key = $2,
         publication_expected_revision = $3,
         publication_expected_hash = $4,
         publication_requested_at = $5,
         last_publish_error = NULL,
         version = version + 1,
         updated_at = now()
     WHERE project_id = $6 AND id = $7
       AND status = 'draft_ready' AND proposed_patch IS NOT NULL
     RETURNING *`,
    [
      input.publicationJobId,
      input.idempotencyKey,
      input.expectedRevision,
      input.expectedHash,
      input.requestedAt,
      input.projectId,
      input.sessionId,
    ],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToCollaborativeEditSession(row) : null;
}

export async function completeCollaborativeEditSession(
  db: Db,
  input: {
    projectId: string;
    sessionId: string;
    currentJiraRevision: string;
    currentJiraHash: string;
    publicationJobId: string;
  },
): Promise<CollaborativeEditSession | null> {
  const result = await db.query<CollaborativeEditSessionRow>(
    `UPDATE collaborative_edit_sessions
     SET status = 'completed',
         proposed_patch = NULL,
         proposal_id = NULL,
         proposed_against_jira_revision = NULL,
         proposed_against_jira_hash = NULL,
         proposed_rationale = NULL,
         proposed_evidence = '[]'::jsonb,
         proposal_created_at = NULL,
         publication_job_id = NULL,
         publication_idempotency_key = NULL,
         publication_expected_revision = NULL,
         publication_expected_hash = NULL,
         publication_requested_at = NULL,
         last_published_job_id = $3,
         last_published_proposal_id = proposal_id,
         last_published_idempotency_key = publication_idempotency_key,
         last_published_expected_revision = publication_expected_revision,
         last_published_expected_hash = publication_expected_hash,
         last_published_requested_at = publication_requested_at,
         last_publish_error = NULL,
         base_jira_revision = $1,
         base_jira_hash = $2,
         current_jira_revision = $1,
         current_jira_hash = $2,
         version = version + 1,
         updated_at = now()
     WHERE project_id = $4 AND id = $5 AND status = 'publishing'
       AND publication_job_id = $3
       AND proposal_id IS NOT NULL
     RETURNING *`,
    [input.currentJiraRevision, input.currentJiraHash, input.publicationJobId, input.projectId, input.sessionId],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToCollaborativeEditSession(row) : null;
}

export async function failCollaborativeEditSession(
  db: Db,
  input: { projectId: string; sessionId: string; publicationJobId: string; error?: string },
): Promise<CollaborativeEditSession | null> {
  const result = await db.query<CollaborativeEditSessionRow>(
    `UPDATE collaborative_edit_sessions
     SET status = 'failed',
         last_publish_error = $4,
         version = version + 1,
         updated_at = now()
     WHERE project_id = $1 AND id = $2 AND status = 'publishing'
       AND publication_job_id = $3
     RETURNING *`,
    [input.projectId, input.sessionId, input.publicationJobId, input.error ?? null],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToCollaborativeEditSession(row) : null;
}

const APPLICATION_SESSION_JOIN = `
  SELECT s.*,
         w.id AS work_item_id,
         w.project_id AS work_item_project_id,
         w.integration_id AS work_item_integration_id,
         w.provider AS work_item_provider,
         w.site_url AS work_item_site_url,
         w.project_key AS work_item_project_key,
         w.external_id AS work_item_external_id,
         w.external_key AS work_item_external_key,
         w.browse_url AS work_item_browse_url,
         w.revision AS work_item_revision,
         w.revision_hash AS work_item_revision_hash,
         w.last_seen_at AS work_item_last_seen_at,
         w.created_at AS work_item_created_at,
         w.updated_at AS work_item_updated_at
    FROM collaborative_edit_sessions s
    JOIN jira_work_items w ON w.id = s.jira_work_item_id AND w.project_id = s.project_id`;

function joinedSessionResult(
  row: CollaborativeEditSessionJoinedRow | null,
): CollaborativeEditSessionWithWorkItem | null {
  if (!row) return null;
  const split = splitJoinedRow(row);
  return {
    session: rowToCollaborativeEditSession(split.session),
    workItem: rowToJiraWorkItem(split.workItem),
  };
}

export async function getApplicationCollaborativeEditSession(
  db: Db,
  input: { projectId: string; sessionId: string; forUpdate?: boolean },
): Promise<CollaborativeEditSessionWithWorkItem | null> {
  const params: unknown[] = [input.sessionId, input.projectId];
  const result = await db.query<CollaborativeEditSessionJoinedRow>(
    `${APPLICATION_SESSION_JOIN}
     WHERE s.id = $1 AND s.project_id = $2
     LIMIT 1${input.forUpdate ? ' FOR UPDATE OF s' : ''}`,
    params,
  );
  return joinedSessionResult(oneOrNull(result.rows));
}

export async function findApplicationCollaborativeEditSessionByStartIdempotencyKey(
  db: Db,
  input: { projectId: string; jiraWorkItemId: string; stage: CollaborativeEditStage; idempotencyKey: string },
): Promise<CollaborativeEditSessionWithWorkItem | null> {
  const result = await db.query<CollaborativeEditSessionJoinedRow>(
    `${APPLICATION_SESSION_JOIN}
     WHERE s.project_id = $1 AND s.jira_work_item_id = $2 AND s.stage = $3
       AND s.start_idempotency_key = $4
     LIMIT 1`,
    [input.projectId, input.jiraWorkItemId, input.stage, input.idempotencyKey],
  );
  return joinedSessionResult(oneOrNull(result.rows));
}

export async function insertApplicationCollaborativeEditSession(
  db: Db,
  input: InsertApplicationCollaborativeEditSessionInput,
): Promise<'inserted' | 'already_exists'> {
  const result = await db.query<{ id: string }>(
    `INSERT INTO collaborative_edit_sessions
       (id, project_id, jira_work_item_id, stage, status,
        base_jira_revision, base_jira_hash, current_jira_revision, current_jira_hash,
        start_idempotency_key, created_by)
     VALUES ($1, $2, $3, $4, 'queued', $5, $6, $5, $6, $7, $8)
     ON CONFLICT (project_id, jira_work_item_id, stage, start_idempotency_key) DO NOTHING
     RETURNING id`,
    [
      input.id,
      input.projectId,
      input.jiraWorkItemId,
      input.stage,
      input.baseJiraRevision,
      input.baseJiraHash,
      input.startIdempotencyKey,
      input.createdBy,
    ],
  );
  return result.rows.length === 0 ? 'already_exists' : 'inserted';
}

export async function saveApplicationCollaborativeEditSession(
  db: Db,
  input: SaveApplicationCollaborativeEditSessionInput,
): Promise<CollaborativeEditSessionWithWorkItem> {
  const proposal = input.proposedPatch === null
    ? null
    : parseJson(
      CollaborativeEditProposalSchema,
      {
        proposalId: input.proposalId,
        baseRevision: {
          revision: input.proposedAgainstJiraRevision,
          hash: input.proposedAgainstJiraHash,
        },
        patch: input.proposedPatch,
        ...(input.proposedRationale === null ? {} : { rationale: input.proposedRationale }),
        evidence: [...input.proposedEvidence],
        createdAt: input.proposalCreatedAt?.toISOString(),
      },
      'collaborative edit proposal',
    );
  const result = await db.query<CollaborativeEditSessionRow>(
    `UPDATE collaborative_edit_sessions
        SET status = $1,
            base_jira_revision = $2,
            base_jira_hash = $3,
            current_jira_revision = $2,
            current_jira_hash = $3,
            proposed_patch = $4,
            proposal_id = $5,
            proposed_against_jira_revision = $6,
            proposed_against_jira_hash = $7,
            proposed_rationale = $8,
            proposed_evidence = $9,
            proposal_created_at = $10,
            active_question_id = $11,
            publication_job_id = $12,
            publication_idempotency_key = $13,
            publication_expected_revision = $14,
            publication_expected_hash = $15,
            publication_requested_at = $16,
            last_published_job_id = $17,
            last_published_proposal_id = $18,
            last_published_idempotency_key = $19,
            last_published_expected_revision = $20,
            last_published_expected_hash = $21,
            last_published_requested_at = $22,
            last_publish_error = $23,
            version = version + 1,
            updated_at = now()
      WHERE project_id = $24 AND id = $25 AND version = $26
      RETURNING *`,
    [
      input.status,
      input.baseJiraRevision,
      input.baseJiraHash,
      proposal === null ? null : json(proposal.patch),
      proposal?.proposalId ?? null,
      proposal?.baseRevision.revision ?? null,
      proposal?.baseRevision.hash ?? null,
      proposal?.rationale ?? null,
      json(proposal?.evidence ?? []),
      input.proposalCreatedAt,
      input.activeQuestionId,
      input.publication?.jobId ?? null,
      input.publication?.idempotencyKey ?? null,
      input.publication?.expectedRevision ?? null,
      input.publication?.expectedHash ?? null,
      input.publication?.requestedAt ?? null,
      input.lastPublishedApproval?.publication.jobId ?? null,
      input.lastPublishedApproval?.proposalId ?? null,
      input.lastPublishedApproval?.publication.idempotencyKey ?? null,
      input.lastPublishedApproval?.publication.expectedRevision ?? null,
      input.lastPublishedApproval?.publication.expectedHash ?? null,
      input.lastPublishedApproval?.publication.requestedAt ?? null,
      input.lastPublishError,
      input.projectId,
      input.sessionId,
      input.expectedVersion,
    ],
  );
  const row = oneOrNull(result.rows);
  if (!row) throw new Error(`Collaborative-edit session '${input.sessionId}' changed concurrently`);
  return (await getApplicationCollaborativeEditSession(db, {
    projectId: input.projectId,
    sessionId: input.sessionId,
  })) ?? (() => { throw new Error(`Collaborative-edit session '${input.sessionId}' disappeared after save`); })();
}
