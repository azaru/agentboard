import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  DeliveredContextPayloadSchema,
  FinishRunPayloadSchema,
  RunListQuerySchema,
  RunStartInputSchema,
} from '@agentboard/contracts';
import {
  finishRunWorkItem,
  getProject,
  recordRunDeliveredContextWork,
  getRunById,
  getRunWorkItem,
  listRunItems,
  startRunWork,
  type CommentMirrorPlanner,
  type PullRequestPlanner,
  type RunVerificationResult,
} from '@agentboard/core';
import {
  adaptersWithCapability,
} from '../../adapters/registry.js';
import { contextSourceProviders } from '../../adapters/contextSourceProviders.js';
import type { AuthInfo } from '../auth.js';
import type { AuthPreHandlerFactory } from './projectRouteTypes.js';
import { err, mapError } from '../errors.js';
import {
  toPendingRunDtos,
  toRunDetailDto,
  toWorkItemDto,
} from '../presenters/projectRuns.js';
import { toRunEvidenceSnapshotDto } from '../presenters/runEvidence.js';
import { verifyRunVerificationTrust } from '../verificationAttestation.js';

type GetAuth = (req: FastifyRequest) => AuthInfo;

type RequireRunAccess = (
  identity: AuthInfo,
  runId: string,
  reply: FastifyReply
) => Promise<{ taskKey: string; projectId: string; capability: string } | null>;

export function registerRunRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireRunAccess: RequireRunAccess;
    commentPlanners: CommentMirrorPlanner[];
  }
): void {
  const {
    pool,
    auth,
    getAuth,
    requireRunAccess,
    commentPlanners,
  } = input;

  const listRuns = async (
    req: FastifyRequest,
    reply: FastifyReply,
    overrides?: { status?: 'pending' }
  ) => {
    const identity = getAuth(req);
    const parsedQuery = RunListQuerySchema.safeParse(req.query ?? {});
    if (!parsedQuery.success) return err(reply, 400, 'bad_request', 'Invalid runs query');
    const q = parsedQuery.data;
    const projectId = await resolveRunProjectFilter(pool, identity, q.project, q.task, reply);
    if (projectId === false) return;
    const runs = await listRunItems(pool, {
      status: overrides?.status ?? q.status,
      workflow: q.workflow,
      taskKey: q.task,
      projectId,
      capabilities: identity.role === 'worker' ? identity.capabilities : null,
    });
    return toPendingRunDtos(runs);
  };

  app.get('/v1/runs', { preHandler: auth('runs:list') }, async (req, reply) => {
    return listRuns(req, reply);
  });

  app.get('/v1/runs/:id', { preHandler: auth('runs:get') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const access = await requireRunAccess(getAuth(req), id, reply);
    if (!access) return;
    try {
      const run = await getRunById(pool, { runId: id });
      return toRunDetailDto(run);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/runs/:id/work-item', { preHandler: auth('runs:work-item') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const access = await requireRunAccess(getAuth(req), id, reply);
    if (!access) return;
    try {
      const workItem = await getRunWorkItem(pool, {
        runId: id,
        taskKey: access.taskKey,
        projectId: access.projectId,
        actor: getAuth(req).name,
        contextProviders: contextSourceProviders(adaptersWithCapability('contextSources')),
      });
      return toWorkItemDto(workItem, access.projectId);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/runs/:id/start', { preHandler: auth('runs:start') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsedBody = RunStartInputSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) return err(reply, 400, 'bad_request', 'worker is required');
    const access = await requireRunAccess(getAuth(req), id, reply);
    if (!access) return;
    try {
      const run = await startRunWork(pool, { runId: id, worker: parsedBody.data.worker });
      return toRunDetailDto(run);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/runs/:id/delivered-context', { preHandler: auth('runs:delivered-context') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = DeliveredContextPayloadSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      const firstPath = parsed.error.issues[0]?.path[0];
      if (firstPath === 'worker') return err(reply, 400, 'bad_request', 'worker is required');
      if (firstPath === 'renderedContext') return err(reply, 400, 'bad_request', 'renderedContext is required');
      if (firstPath === 'files' && parsed.error.issues[0]?.path.length === 1) {
        return err(reply, 400, 'bad_request', 'files must be an array');
      }
      if (firstPath === 'files') {
        return err(reply, 400, 'bad_request', 'files entries require path and content');
      }
      return err(reply, 400, 'bad_request', 'invalid delivered context payload');
    }
    const access = await requireRunAccess(getAuth(req), id, reply);
    if (!access) return;
    try {
      const snapshot = await recordRunDeliveredContextWork(pool, {
        runId: id,
        worker: parsed.data.worker,
        renderedContext: parsed.data.renderedContext,
        files: parsed.data.files,
      });
      return toRunEvidenceSnapshotDto(snapshot);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/runs/:id/finish', { preHandler: auth('runs:finish') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsedBody = FinishRunPayloadSchema.safeParse(req.body ?? {});
    if (!parsedBody.success) {
      return err(reply, 400, 'bad_request', finishRunPayloadError(parsedBody.error.issues[0]?.path ?? []));
    }
    let verification: RunVerificationResult | undefined;
    if (parsedBody.data.verification !== undefined) {
      try {
        verification = verifyRunVerificationTrust(parsedBody.data.verification);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return err(reply, 400, 'bad_request', msg);
      }
    }
    const access = await requireRunAccess(getAuth(req), id, reply);
    if (!access) return;
    try {
      const { result } = await finishRunWorkItem(pool, {
        runId: id,
        taskKey: access.taskKey,
        projectId: access.projectId,
        worker: parsedBody.data.worker,
        status: parsedBody.data.status,
        output: parsedBody.data.output,
        usage: parsedBody.data.usage,
        error: parsedBody.data.error,
        artifacts: parsedBody.data.artifacts ?? [],
        comments: parsedBody.data.comments ?? [],
        head: parsedBody.data.head,
        verification,
        commentPlanners,
        prPlanners: pullRequestPlanners(),
      });
      return toRunDetailDto(result);
    } catch (e) {
      return mapError(e, reply);
    }
  });
}

function pullRequestPlanners(): PullRequestPlanner[] {
  return adaptersWithCapability('pullRequests')
    .flatMap(adapter => {
      const plan = adapter.capabilities.pullRequests?.planPullRequest;
      return plan ? [{ provider: adapter.provider, plan }] : [];
    });
}

function finishRunPayloadError(path: (string | number)[]): string {
  const firstPath = path[0];
  if (firstPath === 'worker') return 'worker is required';
  if (firstPath === 'status') return 'status must be succeeded, failed, or waiting_on_human';
  if (firstPath === 'artifacts') {
    return path.length === 1 ? 'artifacts must be an array' : 'artifacts must contain name and content strings';
  }
  if (firstPath === 'comments') {
    return path.length === 1 ? 'comments must be an array' : 'comments must contain body strings';
  }
  if (firstPath === 'head') return 'head must contain branch and sha strings';
  if (firstPath === 'verification') return 'verification must match the shared RunVerificationResult schema';
  return 'invalid finish payload';
}

async function resolveRunProjectFilter(
  pool: Pool,
  identity: AuthInfo,
  projectIdOrSlug: string | undefined,
  taskKey: string | undefined,
  reply: FastifyReply,
): Promise<string | null | false> {
  if (identity.projectId) {
    if (projectIdOrSlug) {
      const requested = await getProject(pool, projectIdOrSlug);
      if (!requested) {
        err(reply, 404, 'not_found', `Project '${projectIdOrSlug}' not found`);
        return false;
      }
      if (requested.id !== identity.projectId) {
        err(reply, 403, 'forbidden', 'Token is not scoped to this project');
        return false;
      }
    }
    return identity.projectId;
  }

  if (!projectIdOrSlug) {
    if (taskKey) {
      err(reply, 400, 'bad_request', 'project is required when filtering runs by task');
      return false;
    }
    return null;
  }

  const project = await getProject(pool, projectIdOrSlug);
  if (!project) {
    err(reply, 404, 'not_found', `Project '${projectIdOrSlug}' not found`);
    return false;
  }
  return project.id;
}
