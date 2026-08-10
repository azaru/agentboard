import type { Db } from '../../../types.js';
import { one, oneOrNull } from './common.js';

export interface JiraWorkItemRow {
  id: string;
  project_id: string;
  integration_id: string;
  provider: 'jira';
  site_url: string;
  project_key: string;
  external_id: string;
  external_key: string;
  browse_url: string | null;
  revision: string;
  revision_hash: string;
  last_seen_at: Date;
  created_at: Date;
  updated_at: Date;
}

export interface JiraWorkItem {
  id: string;
  projectId: string;
  integrationId: string;
  provider: 'jira';
  siteUrl: string;
  projectKey: string;
  externalId: string;
  externalKey: string;
  browseUrl: string | null;
  revision: string;
  revisionHash: string;
  lastSeenAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpsertJiraWorkItemInput {
  projectId: string;
  integrationId: string;
  siteUrl: string;
  projectKey: string;
  externalId: string;
  externalKey: string;
  browseUrl?: string | null;
  revision: string;
  revisionHash: string;
}

export interface JiraWorkItemLookup {
  projectId: string;
  externalId?: string;
  externalKey?: string;
}

export function rowToJiraWorkItem(row: JiraWorkItemRow): JiraWorkItem {
  return {
    id: row.id,
    projectId: row.project_id,
    integrationId: row.integration_id,
    provider: 'jira',
    siteUrl: row.site_url,
    projectKey: row.project_key,
    externalId: row.external_id,
    externalKey: row.external_key,
    browseUrl: row.browse_url,
    revision: row.revision,
    revisionHash: row.revision_hash,
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function upsertJiraWorkItem(
  db: Db,
  input: UpsertJiraWorkItemInput,
): Promise<JiraWorkItem> {
  const result = await db.query<JiraWorkItemRow>(
    `INSERT INTO jira_work_items
       (project_id, integration_id, provider, site_url, project_key, external_id, external_key,
        browse_url, revision, revision_hash, last_seen_at, updated_at)
     VALUES ($1, $2, 'jira', $3, $4, $5, $6, $7, $8, $9, now(), now())
     ON CONFLICT (project_id, provider, external_id) DO UPDATE
       SET integration_id = EXCLUDED.integration_id,
           site_url = EXCLUDED.site_url,
           project_key = EXCLUDED.project_key,
           external_key = EXCLUDED.external_key,
           browse_url = EXCLUDED.browse_url,
           revision = EXCLUDED.revision,
           revision_hash = EXCLUDED.revision_hash,
           last_seen_at = now(),
           updated_at = now()
       WHERE jira_work_items.integration_id = EXCLUDED.integration_id
         AND jira_work_items.provider = EXCLUDED.provider
         AND jira_work_items.site_url = EXCLUDED.site_url
         AND jira_work_items.project_key = EXCLUDED.project_key
         AND jira_work_items.external_key = EXCLUDED.external_key
     RETURNING *`,
    [
      input.projectId,
      input.integrationId,
      input.siteUrl,
      input.projectKey,
      input.externalId,
      input.externalKey,
      input.browseUrl ?? null,
      input.revision,
      input.revisionHash,
    ],
  );
  return rowToJiraWorkItem(one(result.rows, 'Jira work item'));
}

export async function getJiraWorkItem(
  db: Db,
  lookup: JiraWorkItemLookup,
): Promise<JiraWorkItem | null> {
  const identity = lookup.externalId ?? lookup.externalKey;
  if (!identity || (lookup.externalId !== undefined && lookup.externalKey !== undefined)) {
    throw new Error('provide exactly one Jira external identity');
  }
  const column = lookup.externalId !== undefined ? 'external_id' : 'external_key';
  const result = await db.query<JiraWorkItemRow>(
    `SELECT * FROM jira_work_items
     WHERE project_id = $1 AND provider = 'jira' AND ${column} = $2
     LIMIT 1`,
    [lookup.projectId, identity],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToJiraWorkItem(row) : null;
}

export async function getJiraWorkItemById(
  db: Db,
  projectId: string,
  id: string,
): Promise<JiraWorkItem | null> {
  const result = await db.query<JiraWorkItemRow>(
    `SELECT * FROM jira_work_items WHERE project_id = $1 AND id = $2 LIMIT 1`,
    [projectId, id],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToJiraWorkItem(row) : null;
}

export async function updateJiraWorkItemRevision(
  db: Db,
  input: {
    projectId: string;
    id: string;
    revision: string;
    revisionHash: string;
  },
): Promise<JiraWorkItem | null> {
  const result = await db.query<JiraWorkItemRow>(
    `UPDATE jira_work_items
     SET revision = $1, revision_hash = $2, last_seen_at = now(), updated_at = now()
     WHERE project_id = $3 AND id = $4
     RETURNING *`,
    [input.revision, input.revisionHash, input.projectId, input.id],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToJiraWorkItem(row) : null;
}

export async function listJiraWorkItems(
  db: Db,
  projectId: string,
): Promise<JiraWorkItem[]> {
  const result = await db.query<JiraWorkItemRow>(
    `SELECT * FROM jira_work_items WHERE project_id = $1 ORDER BY updated_at DESC, external_key`,
    [projectId],
  );
  return result.rows.map(rowToJiraWorkItem);
}
