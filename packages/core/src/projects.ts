import type pg from 'pg';
import type { WorkflowConfig } from './config.js';
import type {
  Db,
  Organization,
  Project,
  EnabledProjectIntegration,
  ProjectIntegration,
  ProjectTemplate,
} from './types.js';
import { appendEvent } from './events.js';
import { withTransaction } from './db.js';
import { NotFoundError, ValidationError } from './errors.js';
import { decryptCredentials, encryptCredentials } from './credentials.js';
import { ensureDefaultAgentProfiles } from './agentProfiles.js';

const DEFAULT_ORG_SLUG = 'default';

const SOFTWARE_TEAM_TEMPLATE_CONFIG: WorkflowConfig = {
  name: 'software-team',
  initialState: 'intake',
  doneState: 'done',
  states: {
    intake: {
      transitions: ['clarify-business'],
    },
    'clarify-business': {
      onEnter: {
        actions: [
          {
            type: 'context.prepare',
            sources: ['task.description', 'project.docs', 'similar_tasks', 'project.decisions'],
          },
          {
            type: 'decision.check',
            areas: ['context', 'workflow-actions', 'adapters'],
          },
        ],
        runWorkflow: 'clarify',
        agentProfile: 'business-clarifier',
        workflowConfig: {
          audience: 'business',
          required_role: 'product',
          context_sources: ['task.description', 'project.docs', 'similar_tasks', 'project.decisions'],
          decision_areas: ['context', 'workflow-actions', 'adapters'],
          question_audit_artifact: 'clarification-question-analysis.md',
          question_contract: [
            'Review docs, prior conversation, previous runs, and relevant code before asking.',
            'Infer what can be inferred and challenge ambiguous terms.',
            'Ask exactly one blocking question at a time.',
            'Include a recommended answer in the question comment.',
            'Explain in the audit artifact why the answer was not inferable and why it blocks progress.',
          ],
          output_artifact: 'refined-spec.md',
          output_contract: [
            'business objective',
            'users/stakeholders',
            'user stories',
            'in scope',
            'expected behavior',
            'non-goals',
            'acceptance criteria',
            'business plan',
            'inferred answers/evidence',
            'assumptions',
            'rejected interpretations',
            'residual risks/questions',
          ],
        },
      },
      onRunFinished: {
        actions: [
          { type: 'artifact.validate', required: ['refined-spec.md'] },
        ],
      },
      exit: {
        to: 'clarify-technical',
      },
      clarifySla: {
        warnAfter: '2d',
        escalateAfter: '5d',
        notify: { comment: true },
      },
    },
    'clarify-technical': {
      onEnter: {
        actions: [
          {
            type: 'context.prepare',
            sources: ['task.description', 'context.refined-spec', 'project.docs', 'similar_tasks', 'project.decisions'],
          },
          {
            type: 'decision.check',
            areas: ['context', 'workflow-actions', 'adapters'],
          },
        ],
        runWorkflow: 'clarify',
        agentProfile: 'technical-clarifier',
        workflowConfig: {
          audience: 'technical',
          required_role: 'engineering',
          context_sources: ['task.description', 'context.refined-spec', 'project.docs', 'similar_tasks', 'project.decisions'],
          decision_areas: ['context', 'workflow-actions', 'adapters'],
          repo_context: true,
          question_audit_artifact: 'clarification-question-analysis.md',
          question_contract: [
            'Inspect the relevant code and docs before asking.',
            'Infer what can be inferred from the existing system.',
            'Ask exactly one blocking question at a time.',
            'Include a recommended answer in the question comment.',
            'Explain in the audit artifact why the answer was not inferable and why it blocks progress.',
          ],
          output_artifacts: ['tech-spec.md', 'acceptance.json', 'technical-scope.json'],
          technical_scope_artifact: 'technical-scope.json',
          output_artifact: 'tech-spec.md',
          output_contract: [
            'implementation plan',
            'components/paths',
            'data/API/workflow changes',
            'edge cases',
            'verification plan',
            'risks',
            'inferred answers/evidence',
            'assumptions',
            'rejected interpretations',
          ],
        },
      },
      onRunFinished: {
        actions: [
          {
            type: 'artifact.validate',
            required: ['tech-spec.md', 'acceptance.json', 'technical-scope.json'],
            acceptance: ['acceptance.json'],
          },
        ],
      },
      exit: {
        to: 'ready-to-develop',
      },
      clarifySla: {
        warnAfter: '2d',
        escalateAfter: '5d',
        notify: { comment: true },
      },
    },
    'ready-to-develop': {
      onEnter: {
        mode: 'queue',
        workers: ['human', 'agent'],
        claimTo: 'in-progress',
      },
      transitions: ['in-progress'],
    },
    'in-progress': {
      transitions: ['review', 'ready-to-develop'],
    },
    review: {
      transitions: ['done', 'in-progress'],
    },
    done: {},
  },
};

const PROJECT_TEMPLATES: ProjectTemplate[] = [
  {
    key: 'software-team',
    name: 'Software Team',
    description: 'Clarification, development, review, and done workflow for software delivery.',
    defaultConfig: SOFTWARE_TEAM_TEMPLATE_CONFIG,
  },
];

function cloneConfig(config: WorkflowConfig): WorkflowConfig {
  return JSON.parse(JSON.stringify(config)) as WorkflowConfig;
}

function slugify(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'project';
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: string }).code === '23505'
  );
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
  template_key: string | null;
  config: object;
  config_yaml: string;
  created_at: Date;
  updated_at: Date;
}): Project {
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    slug: row.slug,
    templateKey: row.template_key,
    config: row.config as WorkflowConfig,
    configYaml: row.config_yaml,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToIntegration(row: {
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
}): ProjectIntegration {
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

function rowToEnabledIntegration(row: {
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
  project_slug: string;
  project_name: string;
  organization_id: string;
  project_config: object;
}): EnabledProjectIntegration {
  return {
    ...rowToIntegration(row),
    project: {
      id: row.project_id,
      slug: row.project_slug,
      name: row.project_name,
      organizationId: row.organization_id,
      config: row.project_config as WorkflowConfig,
    },
  };
}

export function listProjectTemplates(): ProjectTemplate[] {
  return PROJECT_TEMPLATES.map((template) => ({
    ...template,
    defaultConfig: cloneConfig(template.defaultConfig),
  }));
}

export function getProjectTemplate(key: string): ProjectTemplate | null {
  const template = PROJECT_TEMPLATES.find((candidate) => candidate.key === key);
  if (!template) return null;
  return { ...template, defaultConfig: cloneConfig(template.defaultConfig) };
}

export async function getDefaultOrganization(db: Db): Promise<Organization> {
  const res = await db.query<{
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
    [DEFAULT_ORG_SLUG, 'Default Organization']
  );
  return rowToOrganization(res.rows[0]!);
}

export async function createProject(
  db: Db,
  input: {
    name: string;
    slug?: string;
    organizationId?: string;
    templateKey?: string;
    config?: WorkflowConfig;
  }
): Promise<Project> {
  const doCreate = async (tx: pg.PoolClient): Promise<Project> => {
    const orgId = input.organizationId ?? (await getDefaultOrganization(tx)).id;
    const slug = slugify(input.slug ?? input.name);
    const templateKey = input.templateKey ?? 'software-team';
    const template = input.config ? null : getProjectTemplate(templateKey);
    if (!input.config && !template) {
      throw new ValidationError(
        `Unknown project template '${templateKey}'`,
        [`Unknown project template '${templateKey}'`]
      );
    }

    const config = cloneConfig(input.config ?? template!.defaultConfig);
    config.name = slug;

    try {
      const insertedProject = await tx.query<{ id: string }>(
        `INSERT INTO projects (organization_id, name, slug, template_key)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [orgId, input.name, slug, input.config ? null : templateKey]
      );
      const projectId = insertedProject.rows[0]!.id;

      await tx.query(
        `INSERT INTO project_workflow (project_id, config, config_yaml)
         VALUES ($1, $2, '')`,
        [projectId, JSON.stringify(config)]
      );

      const projectRes = await tx.query<{
        id: string;
        organization_id: string;
        name: string;
        slug: string;
        template_key: string | null;
        config: object;
        config_yaml: string;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT
           projects.id,
           projects.organization_id,
           projects.name,
           projects.slug,
           projects.template_key,
           project_workflow.config,
           project_workflow.config_yaml,
           projects.created_at,
           projects.updated_at
         FROM projects
         JOIN project_workflow ON project_workflow.project_id = projects.id
         WHERE projects.id = $1`,
        [projectId]
      );

      const project = rowToProject(projectRes.rows[0]!);
      await ensureDefaultAgentProfiles(tx, project.id);
      await appendEvent(tx, {
        type: 'project.created',
        projectId: project.id,
        actor: 'system',
        payload: { projectId: project.id, name: project.name, slug: project.slug, templateKey: project.templateKey },
      });
      return project;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ValidationError(
          `Project '${input.name}' already exists`,
          [`Project '${input.name}' already exists`]
        );
      }
      throw err;
    }
  };

  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, doCreate);
  }
  return doCreate(db as pg.PoolClient);
}

export async function listProjects(db: Db): Promise<Project[]> {
  const res = await db.query<{
    id: string;
    organization_id: string;
    name: string;
    slug: string;
    template_key: string | null;
    config: object;
    config_yaml: string;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT
       projects.id,
       projects.organization_id,
       projects.name,
       projects.slug,
       projects.template_key,
       project_workflow.config,
       project_workflow.config_yaml,
       projects.created_at,
       projects.updated_at
     FROM projects
     JOIN project_workflow ON project_workflow.project_id = projects.id
     ORDER BY projects.name`
  );
  return res.rows.map(rowToProject);
}

export async function getProject(db: Db, idOrSlug: string): Promise<Project | null> {
  const res = await db.query<{
    id: string;
    organization_id: string;
    name: string;
    slug: string;
    template_key: string | null;
    config: object;
    config_yaml: string;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT
       projects.id,
       projects.organization_id,
       projects.name,
       projects.slug,
       projects.template_key,
       project_workflow.config,
       project_workflow.config_yaml,
       projects.created_at,
       projects.updated_at
     FROM projects
     JOIN project_workflow ON project_workflow.project_id = projects.id
     WHERE projects.id::text = $1 OR projects.slug = $1`,
    [idOrSlug]
  );
  if (res.rows.length === 0) return null;
  return rowToProject(res.rows[0]!);
}

export async function deleteProject(db: Db, idOrSlug: string): Promise<boolean> {
  const res = await db.query<{ id: string }>(
    'DELETE FROM projects WHERE id::text = $1 OR slug = $1 RETURNING id',
    [idOrSlug]
  );
  return res.rows.length > 0;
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
  }
): Promise<ProjectIntegration> {
  const doCreate = async (tx: pg.PoolClient): Promise<ProjectIntegration> => {
    const project = await getProject(tx, projectIdOrSlug);
    if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);

    const provider = input.provider.trim();
    if (!provider) throw new ValidationError('provider is required', ['provider is required']);
    const name = (input.name ?? provider).trim();
    if (!name) throw new ValidationError('name is required', ['name is required']);

    try {
      const encrypted = input.credentials ? encryptCredentials(input.credentials) : null;
      const res = await tx.query<{
        id: string;
        project_id: string;
        provider: string;
        name: string;
        config: object;
        credentials_ref: string | null;
        has_credentials: boolean;
        enabled: boolean;
        created_at: Date;
        updated_at: Date;
      }>(
        `INSERT INTO project_integrations (
           project_id, provider, name, config, credentials_ref,
           credentials_ciphertext, credentials_iv, credentials_tag, enabled
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING
           id, project_id, provider, name, config, credentials_ref,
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
        ]
      );

      const integration = rowToIntegration(res.rows[0]!);
      await appendEvent(tx, {
        type: 'project.integration_created',
        projectId: project.id,
        actor: 'system',
        payload: { projectId: project.id, integrationId: integration.id, provider: integration.provider },
      });
      return integration;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ValidationError(
          `Integration '${name}' for provider '${provider}' already exists`,
          [`Integration '${name}' for provider '${provider}' already exists`]
        );
      }
      throw err;
    }
  };

  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, doCreate);
  }
  return doCreate(db as pg.PoolClient);
}

export async function listProjectIntegrations(
  db: Db,
  projectIdOrSlug: string
): Promise<ProjectIntegration[]> {
  const project = await getProject(db, projectIdOrSlug);
  if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);

  const res = await db.query<{
    id: string;
    project_id: string;
    provider: string;
    name: string;
    config: object;
    credentials_ref: string | null;
    has_credentials: boolean;
    enabled: boolean;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT
       id, project_id, provider, name, config, credentials_ref,
       credentials_ciphertext is not null as has_credentials,
       enabled, created_at, updated_at
     FROM project_integrations
     WHERE project_id = $1
     ORDER BY provider, name`,
    [project.id]
  );
  return res.rows.map(rowToIntegration);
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
  }
): Promise<ProjectIntegration> {
  const doUpdate = async (tx: pg.PoolClient): Promise<ProjectIntegration> => {
    const project = await getProject(tx, projectIdOrSlug);
    if (!project) throw new NotFoundError(`Project '${projectIdOrSlug}' not found`);

    const current = await tx.query<{
      id: string;
      project_id: string;
      provider: string;
      name: string;
      config: object;
      credentials_ref: string | null;
      credentials_ciphertext: string | null;
      credentials_iv: string | null;
      credentials_tag: string | null;
      enabled: boolean;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT
         id, project_id, provider, name, config, credentials_ref,
         credentials_ciphertext, credentials_iv, credentials_tag,
         enabled, created_at, updated_at
       FROM project_integrations
       WHERE project_id = $1 AND id = $2
       FOR UPDATE`,
      [project.id, integrationId]
    );
    if (current.rows.length === 0) {
      throw new NotFoundError(`Integration '${integrationId}' not found`);
    }

    const existing = current.rows[0]!;
    const name = input.name !== undefined ? input.name.trim() : existing.name;
    if (!name) throw new ValidationError('name is required', ['name is required']);

    try {
      const encrypted =
        input.credentials === undefined
          ? undefined
          : input.credentials === null
            ? null
            : encryptCredentials(input.credentials);

      const updated = await tx.query<{
        id: string;
        project_id: string;
        provider: string;
        name: string;
        config: object;
        credentials_ref: string | null;
        has_credentials: boolean;
        enabled: boolean;
        created_at: Date;
        updated_at: Date;
      }>(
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
         RETURNING
           id, project_id, provider, name, config, credentials_ref,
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
        ]
      );

      const integration = rowToIntegration(updated.rows[0]!);
      await appendEvent(tx, {
        type: 'project.integration_updated',
        projectId: project.id,
        actor: 'system',
        payload: { projectId: project.id, integrationId: integration.id, provider: integration.provider },
      });
      return integration;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ValidationError(
          `Integration '${name}' already exists`,
          [`Integration '${name}' already exists`]
        );
      }
      throw err;
    }
  };

  if ('totalCount' in db) {
    return withTransaction(db as pg.Pool, doUpdate);
  }
  return doUpdate(db as pg.PoolClient);
}

export async function listEnabledProjectIntegrationsByProvider(
  db: Db,
  provider: string
): Promise<EnabledProjectIntegration[]> {
  const res = await db.query<{
    id: string;
    project_id: string;
    provider: string;
    name: string;
    config: object;
    credentials_ref: string | null;
    has_credentials: boolean;
    enabled: boolean;
    created_at: Date;
    updated_at: Date;
    project_slug: string;
    project_name: string;
    organization_id: string;
    project_config: object;
  }>(
    `SELECT
       project_integrations.id,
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
       projects.organization_id,
       project_workflow.config as project_config
     FROM project_integrations
     JOIN projects ON projects.id = project_integrations.project_id
     JOIN project_workflow ON project_workflow.project_id = projects.id
     WHERE project_integrations.provider = $1
       AND project_integrations.enabled = true
     ORDER BY projects.name, project_integrations.name`,
    [provider]
  );
  return res.rows.map(rowToEnabledIntegration);
}

export async function getProjectIntegrationCredentials(
  db: Db,
  integrationId: string
): Promise<Record<string, unknown> | null> {
  const res = await db.query<{
    credentials_ciphertext: string | null;
    credentials_iv: string | null;
    credentials_tag: string | null;
  }>(
    `SELECT credentials_ciphertext, credentials_iv, credentials_tag
     FROM project_integrations
     WHERE id = $1`,
    [integrationId]
  );
  if (res.rows.length === 0) throw new NotFoundError(`Integration '${integrationId}' not found`);
  const row = res.rows[0]!;
  if (!row.credentials_ciphertext || !row.credentials_iv || !row.credentials_tag) return null;
  return decryptCredentials({
    ciphertext: row.credentials_ciphertext,
    iv: row.credentials_iv,
    tag: row.credentials_tag,
  });
}
