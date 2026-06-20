import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { Pool } from 'pg';
import {
  verifyToken,
  applyBoardConfig,
  createProject,
  createProjectIntegration,
  createAgentProfile,
  withTransaction,
  listAgentProfiles,
  getBoard,
  getProject,
  getProjectIntegrationCredentials,
  listEnabledProjectIntegrationsByProvider,
  listBoards,
  listProjectIntegrations,
  listProjects,
  listProjectTemplates,
  updateAgentProfile,
  createTask,
  getTask,
  listTasks,
  moveTask,
  claimTask,
  claimNext,
  releaseTask,
  completeTask,
  getContext,
  attachContext,
  getDocumentationDocument,
  addComment,
  listComments,
  createRun,
  getRun,
  listRuns,
  startRun,
  finishRun,
  searchDocumentation,
  listEvents,
  appendEvent,
  updateProjectIntegration,
  NotFoundError,
  ConflictError,
  InvalidTransitionError,
  ValidationError,
  MigrationNeededError,
  parseConfig,
  type EventRow,
  type RunStatus,
  type Task,
} from '@agentboard/core';
import {
  adapterProviderSummaries,
  adaptersWithCapability,
  getAdapter,
} from './adapters/registry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ------------------------------------------------------------
// Error helpers
// ------------------------------------------------------------

function err(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}

function mapError(e: unknown, reply: FastifyReply): unknown {
  if (e instanceof NotFoundError) return err(reply, 404, 'not_found', e.message);
  if (e instanceof ConflictError) return err(reply, 409, 'conflict', e.message);
  if (e instanceof InvalidTransitionError) return err(reply, 422, 'invalid_transition', e.message);
  if (e instanceof ValidationError) return err(reply, 422, 'validation_failed', e.message);
  if (e instanceof MigrationNeededError) {
    return reply.code(422).send({
      error: { code: 'migration_needed', message: e.message, orphaned_states: e.orphanedStates },
    });
  }
  throw e;
}

// ------------------------------------------------------------
// Role-based access
// ------------------------------------------------------------

type Role = 'admin' | 'worker' | 'adapter';
type AuthInfo = {
  id: string;
  name: string;
  role: string;
  organizationId: string | null;
  projectId: string | null;
  capabilities: string[];
};

// route key → allowed roles (admin always implied)
const ALLOWED: Record<string, Role[]> = {
  'adapter-providers:list': ['admin', 'worker', 'adapter'],
  'boards:apply': ['admin'],
  'boards:validate': ['admin', 'worker', 'adapter'],
  'boards:list': ['admin', 'worker', 'adapter'],
  'boards:get': ['admin', 'worker', 'adapter'],
  'project-templates:list': ['admin', 'worker', 'adapter'],
  'projects:create': ['admin'],
  'projects:list': ['admin', 'worker', 'adapter'],
  'projects:get': ['admin', 'worker', 'adapter'],
  'projects:integrations:list': ['admin', 'worker', 'adapter'],
  'projects:integrations:create': ['admin'],
  'projects:integrations:update': ['admin'],
  'projects:integrations:sync': ['admin'],
  'projects:documentation:list': ['admin', 'worker', 'adapter'],
  'projects:documentation:get': ['admin', 'worker', 'adapter'],
  'projects:agent-profiles:list': ['admin', 'worker', 'adapter'],
  'projects:agent-profiles:create': ['admin'],
  'projects:agent-profiles:update': ['admin'],
  'tasks:create': ['admin', 'adapter'],
  'tasks:list': ['admin', 'worker', 'adapter'],
  'tasks:get': ['admin', 'worker', 'adapter'],
  'tasks:context:get': ['admin', 'worker', 'adapter'],
  'tasks:move': ['admin', 'worker', 'adapter'],
  'tasks:claim': ['admin', 'worker'],
  'tasks:release': ['admin', 'worker'],
  'tasks:done': ['admin', 'worker'],
  'tasks:comments:post': ['admin', 'worker', 'adapter'],
  'tasks:comments:list': ['admin', 'worker', 'adapter'],
  'tasks:context:post': ['admin', 'worker', 'adapter'],
  'tasks:runs:post': ['admin', 'worker'],
  'queues:next': ['admin', 'worker'],
  'runs:list': ['admin', 'worker', 'adapter'],
  'runs:get': ['admin', 'worker', 'adapter'],
  'runs:work-item': ['admin', 'worker'],
  'runs:start': ['admin', 'worker'],
  'runs:finish': ['admin', 'worker'],
  'events:list': ['admin', 'worker', 'adapter'],
  'events:stream': ['admin', 'worker', 'adapter'],
};

export interface ServerOpts {
  pool: Pool;
}

export async function buildServer(opts: ServerOpts) {
  const { pool } = opts;

  const fastify = Fastify({ logger: false });

  // Pre-handler factory: verify bearer (or ?token for SSE), enforce role
  const auth = (
    routeKey: string,
    allowQueryToken = false
  ) => async (req: FastifyRequest, reply: FastifyReply) => {
    let token: string | undefined;

    const header = req.headers['authorization'];
    if (typeof header === 'string' && header.startsWith('Bearer ')) {
      token = header.slice(7);
    }

    if (!token && allowQueryToken) {
      const q = req.query as Record<string, string>;
      if (typeof q['token'] === 'string') token = q['token'];
    }

    if (!token) return err(reply, 401, 'unauthorized', 'Missing token');

    const identity = await verifyToken(pool, token);
    if (!identity) return err(reply, 401, 'unauthorized', 'Invalid token');

    const allowed = ALLOWED[routeKey] ?? (['admin', 'worker', 'adapter'] as Role[]);
    if (!allowed.includes(identity.role as Role)) {
      return err(reply, 403, 'forbidden', 'Insufficient role');
    }

    (req as FastifyRequest & { auth: AuthInfo }).auth = identity;
  };

  const getAuth = (req: FastifyRequest) =>
    (req as FastifyRequest & { auth: AuthInfo }).auth;

  const asRecord = (value: unknown): Record<string, unknown> | undefined =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : undefined;

  const hasOwn = (value: object, key: string) =>
    Object.prototype.hasOwnProperty.call(value, key);

  const hasProjectAccess = (identity: AuthInfo, projectId: string): boolean =>
    identity.role === 'admin' || identity.projectId === null || identity.projectId === projectId;

  const hasCapabilityAccess = (identity: AuthInfo, capability: string): boolean =>
    identity.role === 'admin' ||
    identity.capabilities.length === 0 ||
    identity.capabilities.includes(capability);

  const requireProjectAccess = (identity: AuthInfo, projectId: string, reply: FastifyReply): boolean => {
    if (hasProjectAccess(identity, projectId)) return true;
    err(reply, 403, 'forbidden', 'Token is not scoped to this project');
    return false;
  };

  const requireRunAccess = async (
    identity: AuthInfo,
    runId: string,
    reply: FastifyReply
  ): Promise<{ taskKey: string; projectId: string; capability: string } | null> => {
    const res = await pool.query<{
      task_key: string;
      project_id: string;
      capability: string | null;
      workflow: string;
    }>(
      `SELECT
         t.key AS task_key,
         p.id AS project_id,
         r.agent_profile_snapshot->>'capability' AS capability,
         r.workflow
       FROM runs r
       JOIN tasks t ON t.id = r.task_id
       JOIN projects p ON p.board_id = t.board_id
       WHERE r.id = $1`,
      [runId]
    );
    if (res.rows.length === 0) {
      err(reply, 404, 'not_found', `Run '${runId}' not found`);
      return null;
    }
    const row = res.rows[0]!;
    const capability = row.capability || row.workflow;
    if (!requireProjectAccess(identity, row.project_id, reply)) return null;
    if (!hasCapabilityAccess(identity, capability)) {
      err(reply, 403, 'forbidden', 'Token is not scoped to this capability');
      return null;
    }
    return { taskKey: row.task_key, projectId: row.project_id, capability };
  };

  const requireTaskProjectAccess = async (
    identity: AuthInfo,
    key: string,
    reply: FastifyReply
  ): Promise<{ projectId: string } | null> => {
    const res = await pool.query<{ project_id: string }>(
      `SELECT p.id AS project_id
       FROM tasks t
       JOIN projects p ON p.board_id = t.board_id
       WHERE t.key = $1`,
      [key]
    );
    if (res.rows.length === 0) {
      err(reply, 404, 'not_found', `Task '${key}' not found`);
      return null;
    }
    const projectId = res.rows[0]!.project_id;
    if (!requireProjectAccess(identity, projectId, reply)) return null;
    return { projectId };
  };

  const parseCredentials = (
    body: { credentials?: unknown },
    allowNull = false
  ): Record<string, unknown> | null | undefined => {
    if (!hasOwn(body, 'credentials')) return undefined;
    if (body.credentials === null) return allowNull ? null : undefined;
    const credentials = asRecord(body.credentials);
    if (!credentials) {
      throw new ValidationError('credentials must be a JSON object', ['credentials must be a JSON object']);
    }
    return credentials;
  };

  const discoverIntegrationConfig = async (
    provider: string,
    config: Record<string, unknown> | undefined,
    credentials: Record<string, unknown> | undefined
  ): Promise<Record<string, unknown> | undefined> => {
    const input = config ?? {};
    const discover = getAdapter(provider)?.capabilities.discover;
    if (discover) return discover.discoverConfig({ config: input, credentials });
    return config;
  };

  const enabledIntegration = async (projectId: string, integrationId: string, provider: string) =>
    (await listEnabledProjectIntegrationsByProvider(pool, provider))
      .find((candidate) => candidate.project.id === projectId && candidate.id === integrationId);

  const workflowWantsDocumentation = (workflowConfig: unknown): boolean => {
    const config = asRecord(workflowConfig);
    const sources = Array.isArray(config?.['context_sources']) ? config['context_sources'] : [];
    return sources.some((source) => source === 'board.docs' || source === 'project.docs');
  };

  const documentationQueryForWorkItem = (
    task: Task,
    comments: Array<{ body: string }>
  ): string => [
    task.title,
    task.description,
    ...comments.slice(-5).map(comment => comment.body),
  ].filter(Boolean).join('\n');

  const documentationLimitForWorkflow = (workflowConfig: unknown): number => {
    const config = asRecord(workflowConfig);
    const value = config?.['documentation_limit'] ?? config?.['documentationLimit'];
    return typeof value === 'number' ? value : 5;
  };

  const mirrorAgentBoardComment = async (task: Task | null, author: string, body: string): Promise<void> => {
    if (!task) return;
    for (const adapter of adaptersWithCapability('comments')) {
      const comments = adapter.capabilities.comments;
      if (!comments || !(await comments.canMirror({ task, author }))) continue;
      comments.mirror({ db: pool, task, author, body }).catch(async (mirrorErr: unknown) => {
        try {
          await appendEvent(pool, {
            type: 'comment.mirror_failed',
            taskId: task.id,
            actor: 'system',
            payload: { provider: adapter.provider, error: String(mirrorErr) },
          });
        } catch {
          // best-effort
        }
      });
    }
  };

  // ---- Health ----
  fastify.get('/health', async () => ({ ok: true }));

  fastify.get('/v1/adapter-providers', { preHandler: auth('adapter-providers:list') }, async () =>
    adapterProviderSummaries()
  );

  // ---- Projects ----
  fastify.get('/v1/project-templates', { preHandler: auth('project-templates:list') }, async () =>
    listProjectTemplates()
  );

  fastify.post('/v1/projects', { preHandler: auth('projects:create') }, async (req, reply) => {
    const body = req.body as {
      name?: unknown;
      slug?: unknown;
      templateKey?: unknown;
      integrations?: unknown;
    };
    if (typeof body?.name !== 'string') return err(reply, 400, 'bad_request', 'name is required');

    try {
      const parsedIntegrations = Array.isArray(body.integrations)
        ? body.integrations.map((item) => {
            const integration = item as {
              provider?: unknown;
              name?: unknown;
              config?: unknown;
              credentialsRef?: unknown;
              credentials?: unknown;
              enabled?: unknown;
            };
            if (typeof integration.provider !== 'string') {
              throw new ValidationError('integration provider is required', ['integration provider is required']);
            }
            return {
              provider: integration.provider,
              name: typeof integration.name === 'string' ? integration.name : undefined,
              config:
                asRecord(integration.config),
              credentialsRef: typeof integration.credentialsRef === 'string' ? integration.credentialsRef : undefined,
              credentials: parseCredentials(integration) ?? undefined,
              enabled: typeof integration.enabled === 'boolean' ? integration.enabled : undefined,
            };
          })
        : [];

      const { project, integrations } = await withTransaction(pool, async (tx) => {
        const project = await createProject(tx, {
          name: body.name as string,
          slug: typeof body.slug === 'string' ? body.slug : undefined,
          templateKey: typeof body.templateKey === 'string' ? body.templateKey : undefined,
        });
        const integrations: Awaited<ReturnType<typeof createProjectIntegration>>[] = [];
        for (const integration of parsedIntegrations) {
          integrations.push(await createProjectIntegration(tx, project.id, integration));
        }
        return { project, integrations };
      });

      return reply.code(201).send({ project, integrations });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.get('/v1/projects', { preHandler: auth('projects:list') }, async () => listProjects(pool));

  fastify.get('/v1/projects/:id', { preHandler: auth('projects:get') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    return project;
  });

  fastify.get('/v1/projects/:id/integrations', { preHandler: auth('projects:integrations:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      return await listProjectIntegrations(pool, id);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/projects/:id/integrations', { preHandler: auth('projects:integrations:create') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = req.body as {
      provider?: unknown;
      name?: unknown;
      config?: unknown;
      credentialsRef?: unknown;
      credentials?: unknown;
      discover?: unknown;
      enabled?: unknown;
    };
    if (typeof body?.provider !== 'string') return err(reply, 400, 'bad_request', 'provider is required');

    try {
      const credentials = parseCredentials(body) ?? undefined;
      const config = asRecord(body.config);
      const discoveredConfig = body.discover === true
        ? await discoverIntegrationConfig(body.provider, config, credentials)
        : config;
      const integration = await createProjectIntegration(pool, id, {
        provider: body.provider,
        name: typeof body.name === 'string' ? body.name : undefined,
        config: discoveredConfig,
        credentialsRef: typeof body.credentialsRef === 'string' ? body.credentialsRef : undefined,
        credentials,
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      });
      return reply.code(201).send(integration);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.get('/v1/projects/:id/agent-profiles', { preHandler: auth('projects:agent-profiles:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const identity = getAuth(req);
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(identity, project.id, reply)) return;
    try {
      return await listAgentProfiles(pool, id);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.get('/v1/projects/:id/documentation', { preHandler: auth('projects:documentation:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as { query?: string; limit?: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      return await searchDocumentation(pool, project.id, {
        query: q.query,
        limit: q.limit ? Number(q.limit) : undefined,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.get('/v1/projects/:id/documentation/:docId', { preHandler: auth('projects:documentation:get') }, async (req, reply) => {
    const { id, docId } = req.params as { id: string; docId: string };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const doc = await getDocumentationDocument(pool, project.id, docId);
      if (!doc) return err(reply, 404, 'not_found', `Documentation document '${docId}' not found`);
      return doc;
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/projects/:id/agent-profiles', { preHandler: auth('projects:agent-profiles:create') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as {
      key?: unknown;
      name?: unknown;
      capability?: unknown;
      executor_type?: unknown;
      executor_key?: unknown;
      executor_config?: unknown;
      prompt_template?: unknown;
      model_config?: unknown;
      enabled?: unknown;
    };
    if (typeof b?.key !== 'string' || typeof b?.name !== 'string' || typeof b?.capability !== 'string') {
      return err(reply, 400, 'bad_request', 'key, name, and capability are required');
    }
    if (b.executor_type !== undefined && b.executor_type !== 'remote_worker' && b.executor_type !== 'managed') {
      return err(reply, 400, 'bad_request', 'executor_type must be remote_worker or managed');
    }
    try {
      const profile = await createAgentProfile(pool, id, {
        key: b.key,
        name: b.name,
        capability: b.capability,
        executorType: b.executor_type as 'remote_worker' | 'managed' | undefined,
        executorKey: typeof b.executor_key === 'string' ? b.executor_key : undefined,
        executorConfig: asRecord(b.executor_config) ?? {},
        promptTemplate: typeof b.prompt_template === 'string' ? b.prompt_template : undefined,
        modelConfig: asRecord(b.model_config) ?? {},
        enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined,
      });
      return reply.code(201).send(profile);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.patch('/v1/projects/:id/agent-profiles/:profileId', { preHandler: auth('projects:agent-profiles:update') }, async (req, reply) => {
    const { id, profileId } = req.params as { id: string; profileId: string };
    const b = req.body as {
      key?: unknown;
      name?: unknown;
      capability?: unknown;
      executor_type?: unknown;
      executor_key?: unknown;
      executor_config?: unknown;
      prompt_template?: unknown;
      model_config?: unknown;
      enabled?: unknown;
    };
    if (b.executor_type !== undefined && b.executor_type !== 'remote_worker' && b.executor_type !== 'managed') {
      return err(reply, 400, 'bad_request', 'executor_type must be remote_worker or managed');
    }
    try {
      return await updateAgentProfile(pool, id, profileId, {
        key: typeof b.key === 'string' ? b.key : undefined,
        name: typeof b.name === 'string' ? b.name : undefined,
        capability: typeof b.capability === 'string' ? b.capability : undefined,
        executorType: b.executor_type as 'remote_worker' | 'managed' | undefined,
        executorKey: typeof b.executor_key === 'string' ? b.executor_key : undefined,
        executorConfig: asRecord(b.executor_config),
        promptTemplate: typeof b.prompt_template === 'string' ? b.prompt_template : undefined,
        modelConfig: asRecord(b.model_config),
        enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.patch('/v1/projects/:id/integrations/:integrationId', { preHandler: auth('projects:integrations:update') }, async (req, reply) => {
    const { id, integrationId } = req.params as { id: string; integrationId: string };
    const body = req.body as {
      name?: unknown;
      config?: unknown;
      credentialsRef?: unknown;
      credentials?: unknown;
      enabled?: unknown;
    };

    try {
      return await updateProjectIntegration(pool, id, integrationId, {
        name: typeof body.name === 'string' ? body.name : undefined,
        config:
          asRecord(body.config),
        credentialsRef:
          typeof body.credentialsRef === 'string' || body.credentialsRef === null
            ? body.credentialsRef
            : undefined,
        credentials: parseCredentials(body, true),
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/projects/:id/integrations/:integrationId/sync', { preHandler: auth('projects:integrations:sync') }, async (req, reply) => {
    const { id, integrationId } = req.params as { id: string; integrationId: string };

    try {
      const configured = (await listProjectIntegrations(pool, id)).find(candidate => candidate.id === integrationId);
      if (!configured?.enabled) {
        return err(reply, 404, 'not_found', `Enabled integration '${integrationId}' not found`);
      }

      const adapter = getAdapter(configured.provider);
      const sync = adapter?.capabilities.sync;
      if (!sync) {
        return err(reply, 400, 'bad_request', `Integration '${configured.provider}' does not support sync`);
      }
      const integration = await enabledIntegration(id, integrationId, configured.provider);
      if (!integration) {
        return err(reply, 404, 'not_found', `Enabled ${configured.provider} integration '${integrationId}' not found`);
      }
      const credentials = await getProjectIntegrationCredentials(pool, integration.id);
      const result = await sync.sync({
        db: pool,
        integration,
        credentials,
        actor: getAuth(req).name,
      });
      return reply.send(result);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  // ---- Boards ----
  fastify.post('/v1/boards/apply', { preHandler: auth('boards:apply') }, async (req, reply) => {
    const body = req.body as { yaml?: unknown; migrate?: unknown };
    if (typeof body?.yaml !== 'string') return err(reply, 400, 'bad_request', 'yaml is required');
    const migrateMap =
      body.migrate !== null &&
      typeof body.migrate === 'object' &&
      !Array.isArray(body.migrate)
        ? (body.migrate as Record<string, string>)
        : undefined;
    try {
      const result = await applyBoardConfig(pool, body.yaml, migrateMap);
      return reply.send(result);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/boards/validate', { preHandler: auth('boards:validate') }, async (req, reply) => {
    const body = req.body as { yaml?: unknown };
    if (typeof body?.yaml !== 'string') return err(reply, 400, 'bad_request', 'yaml is required');
    return parseConfig(body.yaml);
  });

  fastify.get('/v1/boards', { preHandler: auth('boards:list') }, async () => listBoards(pool));

  fastify.get('/v1/boards/:name', { preHandler: auth('boards:get') }, async (req, reply) => {
    const { name } = req.params as { name: string };
    const board = await getBoard(pool, name);
    if (!board) return err(reply, 404, 'not_found', `Board '${name}' not found`);
    return board;
  });

  // ---- Tasks ----
  fastify.post('/v1/tasks', { preHandler: auth('tasks:create') }, async (req, reply) => {
    const b = req.body as {
      board?: unknown; title?: unknown; description?: unknown; state?: unknown;
      external_provider?: unknown; external_id?: unknown;
    };
    if (typeof b?.board !== 'string' || typeof b?.title !== 'string') {
      return err(reply, 400, 'bad_request', 'board and title are required');
    }
    try {
      const task = await createTask(pool, {
        board: b.board,
        title: b.title,
        description: typeof b.description === 'string' ? b.description : undefined,
        state: typeof b.state === 'string' ? b.state : undefined,
        externalProvider: typeof b.external_provider === 'string' ? b.external_provider : undefined,
        externalId: typeof b.external_id === 'string' ? b.external_id : undefined,
        actor: getAuth(req).name,
      });
      return reply.code(201).send(task);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.get('/v1/tasks', { preHandler: auth('tasks:list') }, async (req) => {
    const identity = getAuth(req);
    const q = req.query as { board?: string; state?: string; claimed?: string };
    return listTasks(pool, {
      board: q.board,
      state: q.state,
      claimedBy: q.claimed,
      projectId: identity.role === 'admin' ? null : identity.projectId,
    });
  });

  fastify.get('/v1/tasks/:key', { preHandler: auth('tasks:get') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const access = await requireTaskProjectAccess(getAuth(req), key, reply);
    if (!access) return;
    const task = await getTask(pool, key);
    if (!task) return err(reply, 404, 'not_found', `Task '${key}' not found`);
    const [context, runs] = await Promise.all([
      getContext(pool, key),
      listRuns(pool, { taskKey: key, limit: 5 }),
    ]);
    return { ...task, context, runs };
  });

  fastify.get('/v1/tasks/:key/context', { preHandler: auth('tasks:context:get') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const access = await requireTaskProjectAccess(getAuth(req), key, reply);
    if (!access) return;
    try {
      const docs = await getContext(pool, key);
      return { docs };
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/move', { preHandler: auth('tasks:move') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { to?: unknown; actor?: unknown };
    if (typeof b?.to !== 'string') return err(reply, 400, 'bad_request', 'to is required');
    const access = await requireTaskProjectAccess(getAuth(req), key, reply);
    if (!access) return;
    const actor = typeof b.actor === 'string' ? b.actor : getAuth(req).name;
    try {
      return await moveTask(pool, key, b.to, actor);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/claim', { preHandler: auth('tasks:claim') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { worker?: unknown; ttl_seconds?: unknown };
    if (typeof b?.worker !== 'string') return err(reply, 400, 'bad_request', 'worker is required');
    const access = await requireTaskProjectAccess(getAuth(req), key, reply);
    if (!access) return;
    try {
      return await claimTask(pool, key, b.worker, typeof b.ttl_seconds === 'number' ? b.ttl_seconds : undefined);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/release', { preHandler: auth('tasks:release') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { worker?: unknown };
    if (typeof b?.worker !== 'string') return err(reply, 400, 'bad_request', 'worker is required');
    const access = await requireTaskProjectAccess(getAuth(req), key, reply);
    if (!access) return;
    try {
      return await releaseTask(pool, key, b.worker);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/done', { preHandler: auth('tasks:done') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { worker?: unknown; output?: unknown };
    const actor = typeof b?.worker === 'string' ? b.worker : getAuth(req).name;
    const access = await requireTaskProjectAccess(getAuth(req), key, reply);
    if (!access) return;
    try {
      return await completeTask(pool, key, actor, b?.output);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.get('/v1/tasks/:key/comments', { preHandler: auth('tasks:comments:list') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const access = await requireTaskProjectAccess(getAuth(req), key, reply);
    if (!access) return;
    try {
      return await listComments(pool, key);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/comments', { preHandler: auth('tasks:comments:post') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { author?: unknown; body?: unknown; external_id?: unknown };
    if (typeof b?.author !== 'string' || typeof b?.body !== 'string') {
      return err(reply, 400, 'bad_request', 'author and body are required');
    }
    const access = await requireTaskProjectAccess(getAuth(req), key, reply);
    if (!access) return;
    try {
      const comment = await addComment(pool, key, {
        author: b.author,
        body: b.body,
        externalId: typeof b.external_id === 'string' ? b.external_id : undefined,
      });
      if (comment === null) return reply.code(200).send({ duplicate: true });

      // Mirror to external work systems when the comment originated in AgentBoard.
      const task = await getTask(pool, key);
      await mirrorAgentBoardComment(task, b.author, b.body);

      return reply.code(201).send(comment);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/context', { preHandler: auth('tasks:context:post') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { name?: unknown; content?: unknown; created_by?: unknown };
    if (
      typeof b?.name !== 'string' ||
      typeof b?.content !== 'string' ||
      typeof b?.created_by !== 'string'
    ) {
      return err(reply, 400, 'bad_request', 'name, content, and created_by are required');
    }
    const access = await requireTaskProjectAccess(getAuth(req), key, reply);
    if (!access) return;
    try {
      const doc = await attachContext(pool, key, { name: b.name, content: b.content, createdBy: b.created_by });
      return reply.code(201).send(doc);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/tasks/:key/runs', { preHandler: auth('tasks:runs:post') }, async (req, reply) => {
    const { key } = req.params as { key: string };
    const b = req.body as { workflow?: unknown; agent_profile?: unknown; workflow_config?: unknown };
    if (typeof b?.workflow !== 'string') return err(reply, 400, 'bad_request', 'workflow is required');
    const access = await requireTaskProjectAccess(getAuth(req), key, reply);
    if (!access) return;
    try {
      const run = await createRun(pool, {
        taskKey: key,
        workflow: b.workflow,
        agentProfileKey: typeof b.agent_profile === 'string' ? b.agent_profile : undefined,
        workflowConfig: b.workflow_config,
      });
      if (run === null) return err(reply, 409, 'conflict', 'Duplicate run (dedup)');
      return reply.code(201).send(run);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  // ---- Queues ----
  fastify.post('/v1/queues/:state/next', { preHandler: auth('queues:next') }, async (req, reply) => {
    const { state } = req.params as { state: string };
    const b = req.body as { board?: unknown; worker?: unknown; ttl_seconds?: unknown };
    if (typeof b?.board !== 'string' || typeof b?.worker !== 'string') {
      return err(reply, 400, 'bad_request', 'board and worker are required');
    }
    try {
      const task = await claimNext(
        pool, b.board, state, b.worker,
        typeof b.ttl_seconds === 'number' ? b.ttl_seconds : undefined
      );
      if (task === null) return reply.code(204).send();
      return reply.code(200).send(task);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  // ---- Runs ----
  fastify.get('/v1/runs', { preHandler: auth('runs:list') }, async (req) => {
    const identity = getAuth(req);
    const q = req.query as { status?: string; workflow?: string; task?: string };
    return listRuns(pool, {
      status: q.status as RunStatus | undefined,
      workflow: q.workflow,
      taskKey: q.task,
      projectId: identity.role === 'admin' ? null : identity.projectId,
      capabilities: identity.role === 'worker' ? identity.capabilities : null,
    });
  });

  fastify.get('/v1/runs/:id', { preHandler: auth('runs:get') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const access = await requireRunAccess(getAuth(req), id, reply);
    if (!access) return;
    const run = await getRun(pool, id);
    if (!run) return err(reply, 404, 'not_found', `Run '${id}' not found`);
    return run;
  });

  fastify.get('/v1/runs/:id/work-item', { preHandler: auth('runs:work-item') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const access = await requireRunAccess(getAuth(req), id, reply);
    if (!access) return;
    const run = await getRun(pool, id);
    if (!run) return err(reply, 404, 'not_found', `Run '${id}' not found`);
    const [task, contextDocs, comments, runs] = await Promise.all([
      getTask(pool, access.taskKey),
      getContext(pool, access.taskKey),
      listComments(pool, access.taskKey),
      listRuns(pool, { taskKey: access.taskKey, limit: 20 }),
    ]);
    if (!task) return err(reply, 404, 'not_found', `Task '${access.taskKey}' not found`);
    const documentation = workflowWantsDocumentation(run.workflowConfig)
      ? await searchDocumentation(pool, access.projectId, {
          query: documentationQueryForWorkItem(task, comments),
          limit: documentationLimitForWorkflow(run.workflowConfig),
        })
      : [];
    return {
      run,
      task,
      workflowConfig: run.workflowConfig,
      agentProfileSnapshot: run.agentProfileSnapshot,
      contextDocs,
      documentation,
      comments,
      conversation: comments,
      previousRuns: runs.filter(candidate => candidate.id !== run.id),
    };
  });

  fastify.post('/v1/runs/:id/start', { preHandler: auth('runs:start') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as { worker?: unknown };
    if (typeof b?.worker !== 'string') return err(reply, 400, 'bad_request', 'worker is required');
    const access = await requireRunAccess(getAuth(req), id, reply);
    if (!access) return;
    try {
      return await startRun(pool, id, b.worker);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  fastify.post('/v1/runs/:id/finish', { preHandler: auth('runs:finish') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as {
      worker?: unknown;
      status?: unknown;
      output?: unknown;
      error?: unknown;
      artifacts?: unknown;
      comments?: unknown;
    };
    const valid = ['succeeded', 'failed', 'waiting_on_human'] as const;
    if (typeof b?.worker !== 'string') return err(reply, 400, 'bad_request', 'worker is required');
    if (!valid.includes(b?.status as typeof valid[number])) {
      return err(reply, 400, 'bad_request', 'status must be succeeded, failed, or waiting_on_human');
    }
    if (b.artifacts !== undefined && !Array.isArray(b.artifacts)) {
      return err(reply, 400, 'bad_request', 'artifacts must be an array');
    }
    if (b.comments !== undefined && !Array.isArray(b.comments)) {
      return err(reply, 400, 'bad_request', 'comments must be an array');
    }
    const artifacts: Array<{ name: string; content: string; mimeType?: string }> = [];
    for (const item of Array.isArray(b.artifacts) ? b.artifacts : []) {
      const artifact = asRecord(item);
      if (
        !artifact ||
        typeof artifact['name'] !== 'string' ||
        typeof artifact['content'] !== 'string' ||
        (artifact['mimeType'] !== undefined && typeof artifact['mimeType'] !== 'string')
      ) {
        return err(reply, 400, 'bad_request', 'artifacts must contain name and content strings');
      }
      artifacts.push({
        name: artifact['name'],
        content: artifact['content'],
        mimeType: artifact['mimeType'],
      });
    }
    const comments: Array<{ body: string }> = [];
    for (const item of Array.isArray(b.comments) ? b.comments : []) {
      const comment = asRecord(item);
      if (!comment || typeof comment['body'] !== 'string') {
        return err(reply, 400, 'bad_request', 'comments must contain body strings');
      }
      comments.push({ body: comment['body'] });
    }
    const access = await requireRunAccess(getAuth(req), id, reply);
    if (!access) return;
    try {
      const { result, publishJobs } = await withTransaction(pool, async (tx) => {
        for (const artifact of artifacts) {
          await attachContext(tx, access.taskKey, {
            name: artifact.name,
            content: artifact.content,
            createdBy: b.worker as string,
          });
        }
        for (const comment of comments) {
          await addComment(tx, access.taskKey, {
            author: b.worker as string,
            body: comment.body,
          });
        }
        const publishJobs: Array<{ provider: string; integrationId: string }> = [];
        for (const adapter of adaptersWithCapability('artifacts')) {
          const artifactCapability = adapter.capabilities.artifacts;
          if (!artifactCapability) continue;
          const jobs = await artifactCapability.enqueuePublishJobs({
            db: tx,
            taskKey: access.taskKey,
            runId: id,
            artifacts,
            actor: b.worker as string,
          });
          publishJobs.push(...jobs.map(job => ({
            provider: adapter.provider,
            integrationId: job.integrationId,
          })));
        }
        const result = await finishRun(tx, id, {
          worker: b.worker as string,
          status: b.status as 'succeeded' | 'failed' | 'waiting_on_human',
          output: b.output,
          error: typeof b.error === 'string' ? b.error : undefined,
        });
        return { result, publishJobs };
      });
      if (comments.length > 0) {
        const task = await getTask(pool, access.taskKey);
        for (const comment of comments) {
          await mirrorAgentBoardComment(task, b.worker as string, comment.body);
        }
      }
      const uniquePublishRefs = new Map(
        publishJobs.map(job => [`${job.provider}:${job.integrationId}`, job])
      );
      for (const jobRef of uniquePublishRefs.values()) {
        const adapter = getAdapter(jobRef.provider);
        const processPublishJobs = adapter?.capabilities.artifacts?.processPublishJobs;
        if (!processPublishJobs) continue;
        const integration = await enabledIntegration(access.projectId, jobRef.integrationId, jobRef.provider);
        if (!integration) continue;
        const credentials = await getProjectIntegrationCredentials(pool, integration.id);
        processPublishJobs({
          db: pool,
          integration,
          credentials,
          actor: `${jobRef.provider}-adapter`,
        }).catch(async (publishErr: unknown) => {
          try {
            await appendEvent(pool, {
              type: 'documentation.publish_process_failed',
              runId: id,
              actor: 'system',
              payload: { provider: jobRef.provider, integrationId: jobRef.integrationId, error: String(publishErr) },
            });
          } catch {
            // best-effort
          }
        });
      }
      return result;
    } catch (e) {
      return mapError(e, reply);
    }
  });

  // ---- Events (JSON) ----
  fastify.get('/v1/events', { preHandler: auth('events:list') }, async (req) => {
    const q = req.query as { since?: string; task?: string; type?: string };
    return listEvents(pool, { sinceId: q.since, taskId: q.task, type: q.type, limit: 500 });
  });

  // ---- Events (SSE stream) ----
  fastify.get('/v1/events/stream', { preHandler: auth('events:stream', true) }, async (req, reply) => {
    const q = req.query as { since?: string; task?: string; type?: string };

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    let lastId: string | undefined = q.since;
    let closed = false;

    const writeRow = (row: EventRow) => {
      reply.raw.write(`id: ${row.id}\ndata: ${JSON.stringify(row)}\n\n`);
      lastId = row.id;
    };

    // Backfill
    if (lastId !== undefined) {
      try {
        const rows = await listEvents(pool, { sinceId: lastId, taskId: q.task, type: q.type, limit: 500 });
        for (const row of rows) {
          if (closed) break;
          writeRow(row);
        }
      } catch { /* best-effort */ }
    }

    // Detect inject/test environment: no real socket means we should end immediately after backfill.
    // In real HTTP connections, we poll until the client disconnects.
    const isInjectMode = !req.raw.socket || (req.raw.socket as unknown as { writable?: boolean }).writable === undefined;
    if (isInjectMode) {
      reply.raw.end();
      return;
    }

    const pollTimer = setInterval(async () => {
      if (closed) { clearInterval(pollTimer); return; }
      try {
        const rows = await listEvents(pool, { sinceId: lastId, taskId: q.task, type: q.type, limit: 500 });
        for (const row of rows) {
          if (closed) break;
          writeRow(row);
        }
      } catch { /* best-effort */ }
    }, 1000);

    const hbTimer = setInterval(() => {
      if (closed) { clearInterval(hbTimer); return; }
      reply.raw.write(':hb\n\n');
    }, 25000);

    await new Promise<void>((resolve) => {
      const cleanup = () => {
        closed = true;
        clearInterval(pollTimer);
        clearInterval(hbTimer);
        reply.raw.end();
        resolve();
      };
      req.raw.on('close', cleanup);
      req.raw.socket?.on('close', cleanup);
    });
  });

  // ---- Adapter webhook routes ----
  for (const adapter of adaptersWithCapability('webhooks')) {
    await adapter.capabilities.webhooks?.registerRoutes({ app: fastify, db: pool });
  }

  // ---- Static UI ----
  const publicDir = path.resolve(__dirname, '..', 'public');
  fastify.get('/ui', async (_req, reply) => reply.redirect('/ui/'));
  await fastify.register(fastifyStatic, {
    root: publicDir,
    prefix: '/ui',
    decorateReply: false,
    setHeaders: (res) => {
      res.setHeader('Cache-Control', 'no-store');
    },
  });

  return fastify;
}
