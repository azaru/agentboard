import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AgentJobClaimInputSchema,
  AgentJobCompleteInputSchema,
  AgentJobFailInputSchema,
  AgentJobHeartbeatInputSchema,
  AnswerCollaborativeEditInputSchema,
  ApproveCollaborativeEditInputSchema,
  CollaborativeEditSessionStatusSchema,
  CollaborativeEditStageKindSchema,
  CreateCollaborativeEditSessionInputSchema,
  CreateExecutionSessionInputSchema,
  RepositoryMappingInputSchema,
  RunnerHeartbeatInputSchema,
  RunnerPairingCreateInputSchema,
  RunnerPairingExchangeInputSchema,
} from '@agentboard/contracts';
import { err } from '../errors.js';
import type {
  AuthInfo,
  AuthPreHandlerFactory,
} from '../auth.js';
import {
  ProductResetHttpError,
  productResetActor,
  type CollaborativeEditSessionListFilter,
  type ProductResetHttpService,
} from '../productResetService.js';
import type { GetAuth, RequireProjectAccess } from './projectRouteTypes.js';

const SessionListQuerySchema = {
  safeParse(value: unknown) {
    const query = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const allowed = new Set(['jiraIssueId', 'jiraIssueKey', 'stage', 'status']);
    const unknown = Object.keys(query).find((key) => !allowed.has(key));
    if (unknown) {
      return { success: false as const, error: { issues: [{ message: `Unrecognized query key '${unknown}'` }] } };
    }
    const result: {
      jiraIssueId?: string;
      jiraIssueKey?: string;
      stage?: CollaborativeEditSessionListFilter['stage'];
      status?: CollaborativeEditSessionListFilter['status'];
    } = {};
    for (const key of ['jiraIssueId', 'jiraIssueKey'] as const) {
      const valueForKey = query[key];
      if (valueForKey !== undefined) {
        if (typeof valueForKey !== 'string' || valueForKey.length === 0) {
          return { success: false as const, error: { issues: [{ message: `${key} must be a non-empty string` }] } };
        }
        result[key] = valueForKey;
      }
    }
    const stage = query.stage;
    if (stage !== undefined) {
      const parsed = CollaborativeEditStageKindSchema.safeParse(stage);
      if (!parsed.success) return { success: false as const, error: { issues: [{ message: 'Invalid stage' }] } };
      result.stage = parsed.data;
    }
    const status = query.status;
    if (status !== undefined) {
      const parsed = CollaborativeEditSessionStatusSchema.safeParse(status);
      if (!parsed.success) return { success: false as const, error: { issues: [{ message: 'Invalid status' }] } };
      result.status = parsed.data;
    }
    return { success: true as const, data: result as CollaborativeEditSessionListFilter };
  },
};

const RepositoryListQuerySchema = {
  safeParse(value: unknown) {
    const query = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const keys = Object.keys(query);
    if (keys.some((key) => key !== 'enabledOnly')) {
      return { success: false as const, error: { issues: [{ message: 'Invalid repository query' }] } };
    }
    if (query.enabledOnly === undefined) return { success: true as const, data: {} };
    if (query.enabledOnly !== 'true' && query.enabledOnly !== 'false') {
      return { success: false as const, error: { issues: [{ message: 'enabledOnly must be true or false' }] } };
    }
    return { success: true as const, data: { enabledOnly: query.enabledOnly === 'true' } };
  },
};

export type ProductResetRouteInput = {
  service: ProductResetHttpService;
  auth: AuthPreHandlerFactory;
  getAuth: GetAuth;
  requireProductResetProjectAccess: RequireProjectAccess;
};

function requestParams(request: FastifyRequest): Record<string, string> {
  return request.params as Record<string, string>;
}

function workerScopes(identity: AuthInfo, reply: FastifyReply): readonly string[] | null {
  if (identity.role !== 'worker') {
    err(reply, 403, 'forbidden', 'Worker authentication is required');
    return null;
  }
  if (identity.capabilities.length === 0) {
    err(reply, 403, 'forbidden', 'Token has no product-reset capability scope');
    return null;
  }
  return identity.capabilities;
}

function badRequest(reply: FastifyReply, message: string) {
  return err(reply, 400, 'bad_request', message);
}

function mapProductResetError(error: unknown, reply: FastifyReply): unknown {
  if (
    error !== null &&
    typeof error === 'object' &&
    'issues' in error &&
    Array.isArray(error.issues) &&
    typeof error.issues[0]?.message === 'string'
  ) {
    return badRequest(reply, error.issues[0].message);
  }
  if (error instanceof ProductResetHttpError) {
    const status = error.code === 'forbidden' ? 403 : error.code === 'not_found' ? 404 : 409;
    return err(reply, status, error.code, error.message);
  }
  throw error;
}

function actor(identity: AuthInfo) {
  return productResetActor(identity);
}

export function registerProductResetRoutes(
  app: FastifyInstance,
  input: ProductResetRouteInput,
): void {
  const {
    service,
    auth,
    getAuth,
    requireProductResetProjectAccess: requireProjectAccess,
  } = input;

  app.post('/v1/projects/:projectId/collaborative-edit-sessions', {
    preHandler: auth('projects:collaborative-edit:create'),
  }, async (request, reply) => {
    const { projectId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    const parsed = CreateCollaborativeEditSessionInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid input');
    try {
      return reply.code(201).send(await service.createCollaborativeEditSession({
        projectId,
        actor: actor(identity),
        input: parsed.data,
      }));
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.get('/v1/projects/:projectId/collaborative-edit-sessions', {
    preHandler: auth('projects:collaborative-edit:list'),
  }, async (request, reply) => {
    const { projectId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    const parsed = SessionListQuerySchema.safeParse(request.query);
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid query');
    try {
      return await service.listCollaborativeEditSessions({ projectId, filter: parsed.data });
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.get('/v1/projects/:projectId/collaborative-edit-sessions/:sessionId', {
    preHandler: auth('projects:collaborative-edit:get'),
  }, async (request, reply) => {
    const { projectId, sessionId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    try {
      return await service.getCollaborativeEditSession({ projectId, sessionId });
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.get('/v1/projects/:projectId/collaborative-edit-sessions/:sessionId/workspace', {
    preHandler: auth('projects:collaborative-edit:workspace'),
  }, async (request, reply) => {
    const { projectId, sessionId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    try {
      return await service.getCollaborativeEditWorkspace({ projectId, sessionId });
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.post('/v1/projects/:projectId/collaborative-edit-sessions/:sessionId/answer', {
    preHandler: auth('projects:collaborative-edit:answer'),
  }, async (request, reply) => {
    const { projectId, sessionId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    const parsed = AnswerCollaborativeEditInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid input');
    try {
      return await service.answerCollaborativeEditQuestion({ projectId, sessionId, actor: actor(identity), input: parsed.data });
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.post('/v1/projects/:projectId/collaborative-edit-sessions/:sessionId/approve', {
    preHandler: auth('projects:collaborative-edit:approve'),
  }, async (request, reply) => {
    const { projectId, sessionId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    const parsed = ApproveCollaborativeEditInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid input');
    try {
      return await service.approveCollaborativeEdit({ projectId, sessionId, actor: actor(identity), input: parsed.data });
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.post('/v1/projects/:projectId/runner-pairings', {
    preHandler: auth('projects:runner-pairings:create'),
  }, async (request, reply) => {
    const { projectId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    const parsed = RunnerPairingCreateInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid input');
    try {
      return reply.code(201).send(await service.createRunnerPairing({ projectId, actor: actor(identity), input: parsed.data }));
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.post('/v1/runner-pairings/exchange', async (request, reply) => {
    const parsed = RunnerPairingExchangeInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid input');
    try {
      return reply.code(201).send(await service.exchangeRunnerPairing({ input: parsed.data }));
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.get('/v1/projects/:projectId/runners', {
    preHandler: auth('projects:runners:list'),
  }, async (request, reply) => {
    const { projectId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    try {
      return await service.listRunners({ projectId });
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.post('/v1/projects/:projectId/runners/:runnerId/heartbeat', {
    preHandler: auth('projects:runners:heartbeat'),
  }, async (request, reply) => {
    const { projectId, runnerId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    const scopes = workerScopes(identity, reply);
    if (!scopes) return;
    const parsed = RunnerHeartbeatInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid input');
    try {
      return await service.heartbeatRunner({
        projectId,
        runnerId,
        apiKeyId: identity.id,
        capabilities: scopes,
        input: parsed.data,
      });
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.post('/v1/projects/:projectId/repositories', {
    preHandler: auth('projects:repositories:create'),
  }, async (request, reply) => {
    const { projectId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    const parsed = RepositoryMappingInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid input');
    try {
      return reply.code(201).send(await service.registerRepository({ projectId, actor: actor(identity), input: parsed.data }));
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.get('/v1/projects/:projectId/repositories', {
    preHandler: auth('projects:repositories:list'),
  }, async (request, reply) => {
    const { projectId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    const parsed = RepositoryListQuerySchema.safeParse(request.query);
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid query');
    try {
      return await service.listRepositories({ projectId, ...parsed.data });
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.post('/v1/projects/:projectId/agent-jobs/claim', {
    preHandler: auth('projects:agent-jobs:claim'),
  }, async (request, reply) => {
    const { projectId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    const capabilities = workerScopes(identity, reply);
    if (!capabilities) return;
    const parsed = AgentJobClaimInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid input');
    try {
      const result = await service.claimAgentJob({ projectId, apiKeyId: identity.id, capabilities, input: parsed.data });
      if (result === null) return reply.code(204).send();
      return result;
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.post('/v1/projects/:projectId/agent-jobs/:jobId/heartbeat', {
    preHandler: auth('projects:agent-jobs:heartbeat'),
  }, async (request, reply) => {
    const { projectId, jobId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    const capabilities = workerScopes(identity, reply);
    if (!capabilities) return;
    const parsed = AgentJobHeartbeatInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid input');
    try {
      return await service.heartbeatAgentJob({ projectId, jobId, apiKeyId: identity.id, capabilities, input: parsed.data });
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.post('/v1/projects/:projectId/agent-jobs/:jobId/complete', {
    preHandler: auth('projects:agent-jobs:complete'),
  }, async (request, reply) => {
    const { projectId, jobId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    const capabilities = workerScopes(identity, reply);
    if (!capabilities) return;
    const parsed = AgentJobCompleteInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid input');
    try {
      return await service.completeAgentJob({ projectId, jobId, apiKeyId: identity.id, capabilities, input: parsed.data });
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.post('/v1/projects/:projectId/agent-jobs/:jobId/fail', {
    preHandler: auth('projects:agent-jobs:fail'),
  }, async (request, reply) => {
    const { projectId, jobId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    const capabilities = workerScopes(identity, reply);
    if (!capabilities) return;
    const parsed = AgentJobFailInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid input');
    try {
      return await service.failAgentJob({ projectId, jobId, apiKeyId: identity.id, capabilities, input: parsed.data });
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.post('/v1/projects/:projectId/execution-sessions', {
    preHandler: auth('projects:execution:create'),
  }, async (request, reply) => {
    const { projectId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    const parsed = CreateExecutionSessionInputSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error.issues[0]?.message ?? 'Invalid input');
    try {
      return reply.code(201).send(await service.createExecutionSession({ projectId, actor: actor(identity), input: parsed.data }));
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.get('/v1/projects/:projectId/execution-sessions', {
    preHandler: auth('projects:execution:list'),
  }, async (request, reply) => {
    const { projectId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    try {
      return await service.listExecutionSessions({ projectId });
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });

  app.get('/v1/projects/:projectId/execution-sessions/:sessionId', {
    preHandler: auth('projects:execution:get'),
  }, async (request, reply) => {
    const { projectId, sessionId } = requestParams(request);
    const identity = getAuth(request);
    if (!requireProjectAccess(identity, projectId, reply)) return;
    try {
      return await service.getExecutionSession({ projectId, sessionId });
    } catch (error) {
      return mapProductResetError(error, reply);
    }
  });
}
