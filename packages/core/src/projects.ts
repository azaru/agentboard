import type pg from 'pg';
import type {
  Db,
  EnabledProjectIntegration,
  Organization,
  Project,
  ProjectIntegration,
} from './types.js';
import { withTransaction } from './db.js';
import { NotFoundError, ValidationError } from './errors.js';
import { decryptCredentials, encryptCredentials } from './credentials.js';

const DEFAULT_ORG_SLUG = 'default';

function slugify(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'project';
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object'
    && error !== null
    && 'code' in error
    && (error as { code?: unknown }).code === '23505';
}

function rowToOrganization(row: {
  id: string;
  slug: string;
  name: string;
  created_at: Date;
  updated_at: Date;
}): Organization {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToProject(row: {
  id: string;
  organization_id: string;
  name: string;
  slug: string;
  created_at: Date;
  updated_at: Date;
}): Project {
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    slug: row.slug,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

type IntegrationRow = {
  id: string;
  project_id: string;
  provider: string;
  name: string;
  config: object;
  credentials_ref: string | null;
  has_credentials?: boolean;
  enabled: boolean;
  created_at: Date;
  updated_at: Date;
};

function rowToIntegration(row: IntegrationRow): ProjectIntegration {
  return {
    id: row.id,
    projectId: row.project_id,
    provider: row.provider,
    name: row.name,
    config: row.config as Record<string, unknown>,
    credentialsRef: row.credentials_ref,
    hasCredentials: row.has_credentials ?? false,
    enabled: row.enabled,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToEnabledIntegration(row: IntegrationRow & {
  project_slug: string;
  project_name: string;
  organization_id: string;
}): EnabledProjectIntegration {
  return {
    ...rowToIntegration(row),
    project: {
      id: row.project_id,
      organizationId: row.organization_id,
      slug: row.project_slug,
      name: row.project_name,
    },
  };
}

function withOptionalTransaction<T>(db: Db, operation: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  if ('totalCount' in db) return withTransaction(db as pg.Pool, operation);
  return operation(db as pg.PoolClient);
}

export async function getDefaultOrganization(db: Db): Promise<Organization> {
  const result = await db.query<{
    id: string;
    slug: string;
    name: string;
    created_at: Date;
    updated_at: Date;
  }>(
    `INSERT INTO organizations (slug, name)
     VALUES ($1, $2)
     ON CONFLICT (slug) DO UPDATE SET updated_at = organizations.updated_at
     RETURNING id, slug, name, created_at, updated_at`,
    [DEFAULT_ORG_SLUG, 'Default Organization'],
  );
  return rowToOrganization(result.rows[0]!);
}

export async function createProject(
  db: Db,
  input: { name: string; slug?: string; organizationId?: string },
): Promise<Project> {
  return withOptionalTransaction(db, async tx => {
    const name = input.name.trim();
    if (!name) throw new ValidationError('name is required', ['name is required']);
    const organizationId = input.organizationId ?? (await getDefaultOrganization(tx)).id;
    const slug = slugify(input.slug ?? name);

    try {
      const inserted = await tx.query<{
        id: string;
        organization_id: string;
        name: string;
        slug: string;
        created_at: Date;
        updated_at: Date;
      }>(
        `INSERT INTO projects (organization_id, name, slug)
         VALUES ($1, $2, $3)
         RETURNING id, organization_id, name, slug, created_at, updated_at`,
        [organizationId, name, slug],
      );
      return rowToProject(inserted.rows[0]!);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ValidationError(
          `Project '${name}' already exists`,
          [`Project '${name}' already exists`],
        );
      }
      throw error;
    }
  });
}

export async function listProjects(db: Db): Promise<Project[]> {
  const result = await db.query<{
    id: string;
    organization_id: string;
    name: string;
    slug: string;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT id, organization_id, name, slug, created_at, updated_at
     FROM projects
     ORDER BY name`,
  );
  return result.rows.map(rowToProject);
}

export async function getProject(db: Db, idOrSlug: string): Promise<Project | null> {
  const result = await db.query<{
    id: string;
    organization_id: string;
    name: string;
    slug: string;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT id, organization_id, name, slug, created_at, updated_at
     FROM projects
     WHERE id::text = $1 OR slug = $1`,
    [idOrSlug],
  );
  return result.rows.length === 0 ? null : rowToProject(result.rows[0]!);
}

export async function deleteProject(db: Db, idOrSlug: string): Promise<boolean> {
  const result = await db.query<{ id: string }>(
    'DELETE FROM projects WHERE id::text = $1 OR slug = $1 RETURNING id',
    [idOrSlug],
  );
  return result.rows.length > 0;
}

export async function createProjectIntegration(
  db: Db,
  projectIdOrSlug: string,
  input: {
    provider: string;
    name?: string;
    config?: Record<string, unknown>;
    credentialsRef?: string;
    credentials?: Record<string, unknown>;
    enabled?: boolean;
  },
): Promise<ProjectIntegration> {
  return withOptionalTransaction(db, async tx => {
    const project = await getProject(tx, projectIdOrSlug);
    if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);

    const provider = input.provider.trim();
    if (!provider) throw new ValidationError('provider is required', ['provider is required']);
    const name = (input.name ?? provider).trim();
    if (!name) throw new ValidationError('name is required', ['name is required']);

    try {
      const encrypted = input.credentials ? encryptCredentials(input.credentials) : null;
      const result = await tx.query<IntegrationRow>(
        `INSERT INTO project_integrations (
           project_id, provider, name, config, credentials_ref,
           credentials_ciphertext, credentials_iv, credentials_tag, enabled
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, project_id, provider, name, config, credentials_ref,
           credentials_ciphertext is not null as has_credentials,
           enabled, created_at, updated_at`,
        [
          project.id,
          provider,
          name,
          JSON.stringify(input.config ?? {}),
          input.credentialsRef ?? null,
          encrypted?.ciphertext ?? null,
          encrypted?.iv ?? null,
          encrypted?.tag ?? null,
          input.enabled ?? true,
        ],
      );
      return rowToIntegration(result.rows[0]!);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ValidationError(
          `Integration '${name}' for provider '${provider}' already exists`,
          [`Integration '${name}' for provider '${provider}' already exists`],
        );
      }
      throw error;
    }
  });
}

export async function listProjectIntegrations(
  db: Db,
  projectIdOrSlug: string,
): Promise<ProjectIntegration[]> {
  const project = await getProject(db, projectIdOrSlug);
  if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);

  const result = await db.query<IntegrationRow>(
    `SELECT id, project_id, provider, name, config, credentials_ref,
       credentials_ciphertext is not null as has_credentials,
       enabled, created_at, updated_at
     FROM project_integrations
     WHERE project_id = $1
     ORDER BY provider, name`,
    [project.id],
  );
  return result.rows.map(rowToIntegration);
}

export async function updateProjectIntegration(
  db: Db,
  projectIdOrSlug: string,
  integrationId: string,
  input: {
    name?: string;
    config?: Record<string, unknown>;
    credentialsRef?: string | null;
    credentials?: Record<string, unknown> | null;
    enabled?: boolean;
  },
): Promise<ProjectIntegration> {
  return withOptionalTransaction(db, async tx => {
    const project = await getProject(tx, projectIdOrSlug);
    if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);

    const current = await tx.query<IntegrationRow & {
      credentials_ciphertext: string | null;
      credentials_iv: string | null;
      credentials_tag: string | null;
    }>(
      `SELECT id, project_id, provider, name, config, credentials_ref,
         credentials_ciphertext, credentials_iv, credentials_tag,
         enabled, created_at, updated_at
       FROM project_integrations
       WHERE project_id = $1 AND id = $2
       FOR UPDATE`,
      [project.id, integrationId],
    );
    if (current.rows.length === 0) throw new NotFoundError(`Integration '${integrationId}' not found`);

    const existing = current.rows[0]!;
    const name = input.name !== undefined ? input.name.trim() : existing.name;
    if (!name) throw new ValidationError('name is required', ['name is required']);
    const encrypted = input.credentials === undefined
      ? undefined
      : input.credentials === null
        ? null
        : encryptCredentials(input.credentials);

    try {
      const result = await tx.query<IntegrationRow>(
        `UPDATE project_integrations
         SET name = $1,
             config = $2,
             credentials_ref = $3,
             credentials_ciphertext = $4,
             credentials_iv = $5,
             credentials_tag = $6,
             enabled = $7,
             updated_at = now()
         WHERE project_id = $8 AND id = $9
         RETURNING id, project_id, provider, name, config, credentials_ref,
           credentials_ciphertext is not null as has_credentials,
           enabled, created_at, updated_at`,
        [
          name,
          JSON.stringify(input.config ?? existing.config),
          input.credentialsRef !== undefined ? input.credentialsRef : existing.credentials_ref,
          encrypted === undefined ? existing.credentials_ciphertext : encrypted?.ciphertext ?? null,
          encrypted === undefined ? existing.credentials_iv : encrypted?.iv ?? null,
          encrypted === undefined ? existing.credentials_tag : encrypted?.tag ?? null,
          input.enabled ?? existing.enabled,
          project.id,
          integrationId,
        ],
      );
      return rowToIntegration(result.rows[0]!);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ValidationError(
          `Integration '${name}' already exists`,
          [`Integration '${name}' already exists`],
        );
      }
      throw error;
    }
  });
}

export async function listEnabledProjectIntegrationsByProvider(
  db: Db,
  provider: string,
): Promise<EnabledProjectIntegration[]> {
  const result = await db.query<IntegrationRow & {
    project_slug: string;
    project_name: string;
    organization_id: string;
  }>(
    `SELECT project_integrations.id,
       project_integrations.project_id,
       project_integrations.provider,
       project_integrations.name,
       project_integrations.config,
       project_integrations.credentials_ref,
       project_integrations.credentials_ciphertext is not null as has_credentials,
       project_integrations.enabled,
       project_integrations.created_at,
       project_integrations.updated_at,
       projects.slug as project_slug,
       projects.name as project_name,
       projects.organization_id
     FROM project_integrations
     JOIN projects ON projects.id = project_integrations.project_id
     WHERE project_integrations.provider = $1
       AND project_integrations.enabled = true
     ORDER BY projects.name, project_integrations.name`,
    [provider],
  );
  return result.rows.map(rowToEnabledIntegration);
}

export async function getProjectIntegrationCredentials(
  db: Db,
  integrationId: string,
): Promise<Record<string, unknown> | null> {
  const result = await db.query<{
    credentials_ciphertext: string | null;
    credentials_iv: string | null;
    credentials_tag: string | null;
  }>(
    `SELECT credentials_ciphertext, credentials_iv, credentials_tag
     FROM project_integrations
     WHERE id = $1`,
    [integrationId],
  );
  if (result.rows.length === 0) throw new NotFoundError(`Integration '${integrationId}' not found`);
  const row = result.rows[0]!;
  if (!row.credentials_ciphertext || !row.credentials_iv || !row.credentials_tag) return null;
  return decryptCredentials({
    ciphertext: row.credentials_ciphertext,
    iv: row.credentials_iv,
    tag: row.credentials_tag,
  });
}
