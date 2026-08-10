import type { Db } from '../../../types.js';
import { JsonObjectSchema } from '@agentboard/contracts';
import { json, one, oneOrNull, parseJson } from './common.js';

export interface ProjectRepositoryRow {
  id: string;
  project_id: string;
  integration_id: string;
  provider: 'github';
  external_id: string;
  owner: string;
  name: string;
  full_name: string;
  web_url: string | null;
  mapping_key: string;
  default_branch: string | null;
  enabled: boolean;
  metadata: unknown;
  created_at: Date;
  updated_at: Date;
}

export interface ProjectRepository {
  id: string;
  projectId: string;
  integrationId: string;
  provider: 'github';
  externalId: string;
  owner: string;
  name: string;
  fullName: string;
  webUrl: string | null;
  mappingKey: string;
  defaultBranch: string | null;
  enabled: boolean;
  metadata: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpsertProjectRepositoryInput {
  projectId: string;
  integrationId: string;
  externalId: string;
  owner: string;
  name: string;
  fullName: string;
  webUrl?: string | null;
  mappingKey: string;
  defaultBranch?: string | null;
  enabled?: boolean;
  metadata?: Record<string, unknown>;
}

export function rowToProjectRepository(row: ProjectRepositoryRow): ProjectRepository {
  return {
    id: row.id,
    projectId: row.project_id,
    integrationId: row.integration_id,
    provider: 'github',
    externalId: row.external_id,
    owner: row.owner,
    name: row.name,
    fullName: row.full_name,
    webUrl: row.web_url,
    mappingKey: row.mapping_key,
    defaultBranch: row.default_branch,
    enabled: row.enabled,
    metadata: parseJson(JsonObjectSchema, row.metadata, 'project repository metadata'),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function upsertProjectRepository(
  db: Db,
  input: UpsertProjectRepositoryInput,
): Promise<ProjectRepository> {
  const metadata = parseJson(JsonObjectSchema, input.metadata ?? {}, 'project repository metadata');
  const result = await db.query<ProjectRepositoryRow>(
    `INSERT INTO project_repositories
       (project_id, integration_id, provider, external_id, owner, name,
        full_name, web_url, mapping_key, default_branch, enabled, metadata)
     VALUES ($1, $2, 'github', $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (project_id, provider, external_id) DO UPDATE
       SET integration_id = EXCLUDED.integration_id,
           owner = EXCLUDED.owner,
           name = EXCLUDED.name,
           full_name = EXCLUDED.full_name,
           web_url = EXCLUDED.web_url,
           mapping_key = EXCLUDED.mapping_key,
           default_branch = EXCLUDED.default_branch,
           enabled = EXCLUDED.enabled,
           metadata = EXCLUDED.metadata,
           updated_at = now()
     RETURNING *`,
    [
      input.projectId,
      input.integrationId,
      input.externalId,
      input.owner,
      input.name,
      input.fullName,
      input.webUrl ?? null,
      input.mappingKey,
      input.defaultBranch ?? null,
      input.enabled ?? true,
      json(metadata),
    ],
  );
  return rowToProjectRepository(one(result.rows, 'Project repository'));
}

export async function getProjectRepository(
  db: Db,
  input: { projectId: string; repositoryIdOrMappingKey: string },
): Promise<ProjectRepository | null> {
  const result = await db.query<ProjectRepositoryRow>(
    `SELECT * FROM project_repositories
     WHERE project_id = $1
       AND (id::text = $2 OR mapping_key = $2)
     LIMIT 1`,
    [input.projectId, input.repositoryIdOrMappingKey],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToProjectRepository(row) : null;
}

export async function listProjectRepositories(
  db: Db,
  input: { projectId: string; enabledOnly?: boolean },
): Promise<ProjectRepository[]> {
  const enabled = input.enabledOnly === true ? ' AND enabled = true' : '';
  const result = await db.query<ProjectRepositoryRow>(
    `SELECT * FROM project_repositories
     WHERE project_id = $1${enabled}
     ORDER BY mapping_key`,
    [input.projectId],
  );
  return result.rows.map(rowToProjectRepository);
}

export async function setProjectRepositoryEnabled(
  db: Db,
  input: { projectId: string; repositoryId: string; enabled: boolean },
): Promise<ProjectRepository | null> {
  const result = await db.query<ProjectRepositoryRow>(
    `UPDATE project_repositories
     SET enabled = $1, updated_at = now()
     WHERE project_id = $2 AND id = $3
     RETURNING *`,
    [input.enabled, input.projectId, input.repositoryId],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToProjectRepository(row) : null;
}
