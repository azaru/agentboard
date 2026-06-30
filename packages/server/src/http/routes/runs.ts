import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  finishRunWorkItem,
  getProject,
  recordRunDeliveredContextWork,
  getRunById,
  getRunWorkItem,
  listRunItems,
  startRunWork,
  type CapabilityAdapter,
  type CommentMirrorJob,
  type RunVerificationResult,
  type RunStatus,
} from '@agentboard/core';
import {
  adaptersWithCapability,
} from '../../adapters/registry.js';
import type { AuthInfo } from '../auth.js';
import { err, mapError } from '../errors.js';
import { asRecord } from '../parsers.js';
import { toProjectTaskDto } from '../presenters/projectTask.js';
import { verifyRunVerificationTrust } from '../verificationAttestation.js';

type AuthPreHandlerFactory = (
  routeKey: string,
  allowQueryToken?: boolean
) => (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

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
    commentAdapters: CapabilityAdapter[];
    processCommentMirrorJobRefs: (refs: CommentMirrorJob[]) => Promise<void>;
    processDueWorkItemTransitionJobs: () => Promise<void>;
    processPublishJobRefs: (
      projectId: string,
      refs: Array<{ provider: string; integrationId: string }>,
      eventContext?: { runId?: string; actor?: string }
    ) => Promise<void>;
    processPrOpenJobRefs: (
      projectId: string,
      refs: Array<{ provider: string; integrationId: string }>,
      eventContext?: { runId?: string; actor?: string }
    ) => Promise<void>;
  }
): void {
  const {
    pool,
    auth,
    getAuth,
    requireRunAccess,
    commentAdapters,
    processCommentMirrorJobRefs,
    processDueWorkItemTransitionJobs,
    processPublishJobRefs,
    processPrOpenJobRefs,
  } = input;

  const listRuns = async (
    req: FastifyRequest,
    reply: FastifyReply,
    overrides?: { status?: RunStatus }
  ) => {
    const identity = getAuth(req);
    const q = req.query as { status?: string; workflow?: string; task?: string; project?: string };
    const projectId = await resolveRunProjectFilter(pool, identity, q.project, q.task, reply);
    if (projectId === false) return;
    return listRunItems(pool, {
      status: overrides?.status ?? q.status as RunStatus | undefined,
      workflow: q.workflow,
      taskKey: q.task,
      projectId,
      capabilities: identity.role === 'worker' ? identity.capabilities : null,
    });
  };

  app.get('/v1/runs', { preHandler: auth('runs:list') }, async (req, reply) => {
    return listRuns(req, reply);
  });

  app.get('/v1/runs/pending', { preHandler: auth('runs:list') }, async (req, reply) => {
    return listRuns(req, reply, { status: 'pending' });
  });

  app.get('/v1/runs/:id', { preHandler: auth('runs:get') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const access = await requireRunAccess(getAuth(req), id, reply);
    if (!access) return;
    try {
      return await getRunById(pool, { runId: id });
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
        contextAdapters: adaptersWithCapability('contextSources'),
      });
      return {
        ...workItem,
        task: toProjectTaskDto({ id: access.projectId }, workItem.task),
      };
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/runs/:id/start', { preHandler: auth('runs:start') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as { worker?: unknown };
    if (typeof b?.worker !== 'string') return err(reply, 400, 'bad_request', 'worker is required');
    const access = await requireRunAccess(getAuth(req), id, reply);
    if (!access) return;
    try {
      return await startRunWork(pool, { runId: id, worker: b.worker });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/runs/:id/delivered-context', { preHandler: auth('runs:delivered-context') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as {
      worker?: unknown;
      renderedContext?: unknown;
      files?: unknown;
    };
    if (typeof b?.worker !== 'string') return err(reply, 400, 'bad_request', 'worker is required');
    if (typeof b?.renderedContext !== 'string') {
      return err(reply, 400, 'bad_request', 'renderedContext is required');
    }
    if (b.files !== undefined && !Array.isArray(b.files)) {
      return err(reply, 400, 'bad_request', 'files must be an array');
    }
    const files = b.files?.map((file) => {
      if (
        file === null ||
        typeof file !== 'object' ||
        typeof (file as { path?: unknown }).path !== 'string' ||
        typeof (file as { content?: unknown }).content !== 'string'
      ) {
        return null;
      }
      return {
        path: (file as { path: string }).path,
        content: (file as { content: string }).content,
      };
    });
    if (files?.some(file => file === null)) {
      return err(reply, 400, 'bad_request', 'files entries require path and content');
    }
    const access = await requireRunAccess(getAuth(req), id, reply);
    if (!access) return;
    try {
      return await recordRunDeliveredContextWork(pool, {
        runId: id,
        worker: b.worker,
        renderedContext: b.renderedContext,
        files: files as Array<{ path: string; content: string }> | undefined,
      });
    } catch (e) {
      return mapError(e, reply);
    }
  });

  app.post('/v1/runs/:id/finish', { preHandler: auth('runs:finish') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const b = req.body as {
      worker?: unknown;
      status?: unknown;
      output?: unknown;
      usage?: unknown;
      error?: unknown;
      artifacts?: unknown;
      comments?: unknown;
      head?: unknown;
      verification?: unknown;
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
    let head: { branch: string; sha: string; remoteUrl?: string; baseBranch?: string } | undefined;
    if (b.head !== undefined) {
      const headRecord = asRecord(b.head);
      if (
        !headRecord ||
        typeof headRecord['branch'] !== 'string' ||
        typeof headRecord['sha'] !== 'string' ||
        (headRecord['remoteUrl'] !== undefined && typeof headRecord['remoteUrl'] !== 'string') ||
        (headRecord['baseBranch'] !== undefined && typeof headRecord['baseBranch'] !== 'string')
      ) {
        return err(reply, 400, 'bad_request', 'head must contain branch and sha strings');
      }
      head = {
        branch: headRecord['branch'],
        sha: headRecord['sha'],
        remoteUrl: headRecord['remoteUrl'] as string | undefined,
        baseBranch: headRecord['baseBranch'] as string | undefined,
      };
    }
    let verification: RunVerificationResult | undefined;
    if (b.verification !== undefined) {
      const verificationRecord = asRecord(b.verification);
      if (
        !verificationRecord ||
        typeof verificationRecord['passed'] !== 'boolean' ||
        (
          verificationRecord['command'] !== undefined &&
          typeof verificationRecord['command'] !== 'string'
        ) ||
        (
          verificationRecord['exitCode'] !== undefined &&
          typeof verificationRecord['exitCode'] !== 'number'
        ) ||
        (
          verificationRecord['timedOut'] !== undefined &&
          typeof verificationRecord['timedOut'] !== 'boolean'
        ) ||
        (
          verificationRecord['stdoutTail'] !== undefined &&
          typeof verificationRecord['stdoutTail'] !== 'string'
        ) ||
        (
          verificationRecord['stderrTail'] !== undefined &&
          typeof verificationRecord['stderrTail'] !== 'string'
        ) ||
        (
          verificationRecord['durationMs'] !== undefined &&
          typeof verificationRecord['durationMs'] !== 'number'
        ) ||
        (
          verificationRecord['checks'] !== undefined &&
          !Array.isArray(verificationRecord['checks'])
        )
      ) {
        return err(reply, 400, 'bad_request', 'verification must contain passed and valid optional fields');
      }
      const attestationRecord = asRecord(verificationRecord['attestation']);
      let attestation: RunVerificationResult['attestation'];
      if (verificationRecord['attestation'] !== undefined) {
        if (
          !attestationRecord ||
          attestationRecord['type'] !== 'hmac_sha256' ||
          typeof attestationRecord['keyId'] !== 'string' ||
          typeof attestationRecord['payloadHash'] !== 'string' ||
          typeof attestationRecord['signature'] !== 'string'
        ) {
          return err(reply, 400, 'bad_request', 'verification.attestation must contain type, keyId, payloadHash, and signature');
        }
        attestation = {
          type: 'hmac_sha256',
          keyId: attestationRecord['keyId'],
          payloadHash: attestationRecord['payloadHash'],
          signature: attestationRecord['signature'],
        };
      }
      const parsedVerification: RunVerificationResult = {
        passed: verificationRecord['passed'],
        ...(typeof verificationRecord['command'] === 'string'
          ? { command: verificationRecord['command'] }
          : {}),
        ...(typeof verificationRecord['exitCode'] === 'number'
          ? { exitCode: verificationRecord['exitCode'] }
          : {}),
        ...(typeof verificationRecord['timedOut'] === 'boolean'
          ? { timedOut: verificationRecord['timedOut'] }
          : {}),
        ...(typeof verificationRecord['stdoutTail'] === 'string'
          ? { stdoutTail: verificationRecord['stdoutTail'] }
          : {}),
        ...(typeof verificationRecord['stderrTail'] === 'string'
          ? { stderrTail: verificationRecord['stderrTail'] }
          : {}),
        ...(typeof verificationRecord['durationMs'] === 'number'
          ? { durationMs: verificationRecord['durationMs'] }
          : {}),
        ...(Array.isArray(verificationRecord['checks'])
          ? { checks: verificationRecord['checks'] as Array<{ id?: string; name: string; passed: boolean; details?: string }> }
          : {}),
        ...(attestation ? { attestation } : {}),
      };
      try {
        verification = verifyRunVerificationTrust(parsedVerification);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        return err(reply, 400, 'bad_request', msg);
      }
    }
    const access = await requireRunAccess(getAuth(req), id, reply);
    if (!access) return;
    try {
      const { result, publishJobs, commentMirrorJobs, prOpenJobs } = await finishRunWorkItem(pool, {
        runId: id,
        taskKey: access.taskKey,
        projectId: access.projectId,
        worker: b.worker as string,
        status: b.status as 'succeeded' | 'failed' | 'waiting_on_human',
        output: b.output,
        usage: b.usage,
        error: typeof b.error === 'string' ? b.error : undefined,
        artifacts,
        comments,
        head,
        verification,
        artifactAdapters: adaptersWithCapability('artifacts'),
        commentAdapters,
        prAdapters: adaptersWithCapability('pullRequests'),
      });
      await processCommentMirrorJobRefs(commentMirrorJobs);
      await processDueWorkItemTransitionJobs();
      await processPublishJobRefs(access.projectId, publishJobs, { runId: id });
      await processPrOpenJobRefs(access.projectId, prOpenJobs, { runId: id });
      return result;
    } catch (e) {
      return mapError(e, reply);
    }
  });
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
