import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  claimNextTaskInProject,
  checkProjectTaskChecklistItem,
  createProjectTask,
  getProject,
  getClarificationThreadProjection,
  listProjectTaskItems,
  moveTaskInProject,
  recordAttendedVerification,
  answerClarificationThread,
  setTaskMetadata,
  ValidationError,
  type CapabilityAdapter,
  type CommentMirrorJob,
  type RunVerificationResult,
} from '@agentboard/core';
import { err, mapError } from '../errors.js';
import type {
  AuthPreHandlerFactory,
  GetAuth,
  RequireProjectAccess,
} from './projectRouteTypes.js';
import {
  sendAddTaskComment,
  sendAttachTaskContext,
  sendClaimTask,
  sendCompleteTask,
  sendCreateTaskRun,
  sendReleaseTask,
  sendTaskComments,
  sendTaskContext,
  sendTaskDetail,
} from './taskRouteOperations.js';
import { toProjectTaskDto } from '../presenters/projectTask.js';
import { asRecord } from '../parsers.js';
import { verifyRunVerificationTrust } from '../verificationAttestation.js';

export function registerProjectTaskRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
    getAuth: GetAuth;
    requireProjectAccess: RequireProjectAccess;
    commentAdapters: CapabilityAdapter[];
    processCommentMirrorJobRefs: (refs: CommentMirrorJob[]) => Promise<void>;
    processDueWorkItemTransitionJobs: () => Promise<void>;
  }
): void {
  const {
    pool,
    auth,
    getAuth,
    requireProjectAccess,
    commentAdapters,
    processCommentMirrorJobRefs,
    processDueWorkItemTransitionJobs,
  } = input;

  app.post('/v1/projects/:id/tasks', { preHandler: auth('projects:tasks:create') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as {
      title?: unknown;
      description?: unknown;
      state?: unknown;
      external_provider?: unknown;
      external_id?: unknown;
      metadata?: unknown;
    };
    if (typeof b?.title !== 'string') return err(reply, 400, 'bad_request', 'title is required');
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    const authInfo = getAuth(req);
    if (!requireProjectAccess(authInfo, project.id, reply)) return;
    if (b.metadata !== undefined && authInfo.role === 'adapter') {
      return err(reply, 403, 'forbidden', 'Adapters cannot set task metadata');
    }
    try {
      const task = await createProjectTask(pool, {
        projectId: project.id,
        title: b.title,
        description: typeof b.description === 'string' ? b.description : undefined,
        state: typeof b.state === 'string' ? b.state : undefined,
        externalProvider: typeof b.external_provider === 'string' ? b.external_provider : undefined,
        externalId: typeof b.external_id === 'string' ? b.external_id : undefined,
        metadata: b.metadata,
        actor: authInfo.name,
      });
      return reply.code(201).send(toProjectTaskDto(project, task));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/tasks', { preHandler: auth('projects:tasks:list') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const q = req.query as {
      state?: string;
      claimed?: string;
      external_provider?: string;
      include_deleted?: string;
    };
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const tasks = await listProjectTaskItems(pool, {
        projectId: project.id,
        state: q.state,
        claimedBy: q.claimed,
        externalProvider: q.external_provider,
        includeDeleted: q.include_deleted === 'true',
      });
      return tasks.map(task => toProjectTaskDto(project, task));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/tasks/:key', { preHandler: auth('projects:tasks:get') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendTaskDetail(pool, { projectId: project.id, taskKey: key }, reply, task => toProjectTaskDto(project, task));
  });

  app.patch('/v1/projects/:id/tasks/:key/metadata', { preHandler: auth('projects:tasks:metadata:update') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { metadata?: unknown };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    try {
      const task = await setTaskMetadata(pool, {
        projectId: project.id,
        taskKey: key,
        metadata: b?.metadata,
        actor: getAuth(req).name,
      });
      return reply.code(200).send(toProjectTaskDto(project, task));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/tasks/:key/context', { preHandler: auth('projects:tasks:context:get') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendTaskContext(pool, { projectId: project.id, taskKey: key }, reply);
  });

  app.get('/v1/projects/:id/tasks/:key/clarification', { preHandler: auth('projects:tasks:clarification:read') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    try {
      return await getClarificationThreadProjection(pool, { projectId: project.id, taskKey: key });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/tasks/:key/clarification/:threadId/answer', { preHandler: auth('projects:tasks:clarification:answer') }, async (req, reply) => {
    const { id, key, threadId } = req.params as { id: string; key: string; threadId: string };
    const b = req.body as { body?: unknown; external_id?: unknown };
    if (typeof b?.body !== 'string' || !b.body.trim()) {
      return err(reply, 400, 'bad_request', 'body is required');
    }
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    try {
      const result = await answerClarificationThread(pool, {
        projectId: project.id,
        taskKey: key,
        threadId,
        body: b.body,
        author: getAuth(req).name,
        externalId: typeof b.external_id === 'string' ? b.external_id : undefined,
      });
      return reply.code(201).send(result);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/tasks/:key/move', { preHandler: auth('projects:tasks:move') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { to?: unknown };
    if (typeof b?.to !== 'string') return err(reply, 400, 'bad_request', 'to is required');
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    const authInfo = getAuth(req);
    const actor = { name: authInfo.name, role: authInfo.role };
    try {
      const task = await moveTaskInProject(pool, { projectId: project.id, taskKey: key, to: b.to, actor });
      await processDueWorkItemTransitionJobs();
      return toProjectTaskDto(project, task);
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/tasks/:key/checklist/items', { preHandler: auth('projects:tasks:checklist:check') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { item?: unknown };
    if (typeof b?.item !== 'string' || !b.item.trim()) {
      return err(reply, 400, 'bad_request', 'item is required');
    }
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    const authInfo = getAuth(req);
    try {
      await checkProjectTaskChecklistItem(
        pool,
        { projectId: project.id, taskKey: key },
        b.item,
        { name: authInfo.name, role: authInfo.role },
      );
      return reply.code(200).send({ ok: true });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/projects/:id/tasks/:key/claim', { preHandler: auth('projects:tasks:claim') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { worker?: unknown; ttl_seconds?: unknown; source?: unknown };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendClaimTask(
      pool,
      { projectId: project.id, taskKey: key },
      b,
      getAuth(req).name,
      reply,
      task => toProjectTaskDto(project, task),
      processDueWorkItemTransitionJobs,
    );
  });

  app.post('/v1/projects/:id/tasks/:key/release', { preHandler: auth('projects:tasks:release') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { worker?: unknown };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendReleaseTask(pool, { projectId: project.id, taskKey: key }, b, getAuth(req).name, reply, task => toProjectTaskDto(project, task));
  });

  app.post('/v1/projects/:id/tasks/:key/done', { preHandler: auth('projects:tasks:done') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { worker?: unknown; output?: unknown };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    const authInfo = getAuth(req);
    return sendCompleteTask(
      pool,
      { projectId: project.id, taskKey: key },
      b,
      { name: authInfo.name, role: authInfo.role },
      reply,
      task => toProjectTaskDto(project, task),
    );
  });

  app.post('/v1/projects/:id/tasks/:key/verification', { preHandler: auth('projects:tasks:verify') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { verification?: unknown; branch?: unknown };
    const parsedVerification = parseVerification(b?.verification);
    if (!parsedVerification) {
      return err(reply, 400, 'bad_request', 'verification.passed is required');
    }
    const verification = verifyVerificationOrReply(parsedVerification, reply);
    if (!verification) return;
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    try {
      await recordAttendedVerification(pool, {
        projectId: project.id,
        taskKey: key,
        verification,
        reportedBy: getAuth(req).name,
        branch: typeof b.branch === 'string' ? b.branch : undefined,
      });
      return reply.code(200).send({ ok: true });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.get('/v1/projects/:id/tasks/:key/comments', { preHandler: auth('projects:tasks:comments:list') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendTaskComments(pool, { projectId: project.id, taskKey: key }, reply);
  });

  app.post('/v1/projects/:id/tasks/:key/comments', { preHandler: auth('projects:tasks:comments:post') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { author?: unknown; body?: unknown; external_id?: unknown };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendAddTaskComment(pool, { projectId: project.id, taskKey: key }, b, commentAdapters, processCommentMirrorJobRefs, reply);
  });

  app.post('/v1/projects/:id/tasks/:key/context', { preHandler: auth('projects:tasks:context:post') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { name?: unknown; content?: unknown; created_by?: unknown };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendAttachTaskContext(pool, { projectId: project.id, taskKey: key }, b, reply);
  });

  app.post('/v1/projects/:id/tasks/:key/runs', { preHandler: auth('projects:tasks:runs:post') }, async (req, reply) => {
    const { id, key } = req.params as { id: string; key: string };
    const b = req.body as { workflow?: unknown; agent_profile?: unknown; workflow_config?: unknown };
    const project = await requireProjectRouteAccess(id, req, reply);
    if (!project) return;
    return sendCreateTaskRun(pool, { projectId: project.id, taskKey: key }, b, reply);
  });

  app.post('/v1/projects/:id/tasks/claim-next', { preHandler: auth('projects:tasks:claim-next') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as {
      state?: unknown;
      worker?: unknown;
      ttl_seconds?: unknown;
      source?: unknown;
      metadata_filter?: unknown;
    };
    if (typeof b?.state !== 'string' || typeof b?.worker !== 'string') {
      return err(reply, 400, 'bad_request', 'state and worker are required');
    }
    const project = await getProject(pool, id);
    if (!project) return err(reply, 404, 'not_found', `Project '${id}' not found`);
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return;
    try {
      const task = await claimNextTaskInProject(pool, {
        projectId: project.id,
        state: b.state,
        worker: b.worker,
        actor: getAuth(req).name,
        ttlSeconds: typeof b.ttl_seconds === 'number' ? b.ttl_seconds : undefined,
        source: typeof b.source === 'string' ? b.source : undefined,
        metadataFilter: parseClaimNextMetadataFilter(b.metadata_filter),
      });
      if (task === null) return reply.code(204).send();
      await processDueWorkItemTransitionJobs();
      return reply.code(200).send(toProjectTaskDto(project, task));
    } catch (e) {
      return mapError(e, reply);
    }
  });

  async function requireProjectRouteAccess(
    id: string,
    req: FastifyRequest,
    reply: FastifyReply,
  ): Promise<{ id: string } | null> {
    const project = await getProject(pool, id);
    if (!project) {
      err(reply, 404, 'not_found', `Project '${id}' not found`);
      return null;
    }
    if (!requireProjectAccess(getAuth(req), project.id, reply)) return null;
    return project;
  }
}

function parseClaimNextMetadataFilter(value: unknown): { automation: { autoImplement: true } } | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError('Invalid task metadata filter', ['metadata_filter must be an object']);
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== 'automation') {
      throw new ValidationError('Invalid task metadata filter', [`metadata_filter.${key} is not an allowed key`]);
    }
  }
  const automation = record['automation'];
  if (automation === undefined || automation === null || typeof automation !== 'object' || Array.isArray(automation)) {
    throw new ValidationError('Invalid task metadata filter', ['metadata_filter.automation must be an object']);
  }
  const automationRecord = automation as Record<string, unknown>;
  for (const key of Object.keys(automationRecord)) {
    if (key !== 'autoImplement') {
      throw new ValidationError('Invalid task metadata filter', [`metadata_filter.automation.${key} is not an allowed key`]);
    }
  }
  if (automationRecord['autoImplement'] !== true) {
    throw new ValidationError('Invalid task metadata filter', ['metadata_filter.automation.autoImplement must be true']);
  }
  return { automation: { autoImplement: true } };
}

function parseVerification(value: unknown): RunVerificationResult | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record['passed'] !== 'boolean') return null;
  const attestation = parseAttestation(record['attestation']);
  if (record['attestation'] !== undefined && !attestation) return null;
  return {
    passed: record['passed'],
    ...(typeof record['command'] === 'string' ? { command: record['command'] } : {}),
    ...(typeof record['exitCode'] === 'number' ? { exitCode: record['exitCode'] } : {}),
    ...(typeof record['timedOut'] === 'boolean' ? { timedOut: record['timedOut'] } : {}),
    ...(typeof record['stdoutTail'] === 'string' ? { stdoutTail: record['stdoutTail'] } : {}),
    ...(typeof record['stderrTail'] === 'string' ? { stderrTail: record['stderrTail'] } : {}),
    ...(typeof record['durationMs'] === 'number' ? { durationMs: record['durationMs'] } : {}),
    ...(Array.isArray(record['checks']) ? { checks: record['checks'] as RunVerificationResult['checks'] } : {}),
    ...(attestation ? { attestation } : {}),
  };
}

function parseAttestation(value: unknown): RunVerificationResult['attestation'] | null {
  if (value === undefined) return null;
  const record = asRecord(value);
  if (
    !record ||
    record['type'] !== 'hmac_sha256' ||
    typeof record['keyId'] !== 'string' ||
    typeof record['payloadHash'] !== 'string' ||
    typeof record['signature'] !== 'string'
  ) {
    return null;
  }
  return {
    type: 'hmac_sha256',
    keyId: record['keyId'],
    payloadHash: record['payloadHash'],
    signature: record['signature'],
  };
}

function verifyVerificationOrReply(
  verification: RunVerificationResult,
  reply: FastifyReply,
): RunVerificationResult | null {
  try {
    return verifyRunVerificationTrust(verification);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    err(reply, 400, 'bad_request', msg);
    return null;
  }
}
