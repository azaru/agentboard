import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import {
  JiraIssueRevisionConflictError,
  JiraProviderError,
  applyJiraIssuePatch,
  upsertJiraWorkspaceLink,
  type ApplyJiraIssuePatchResult,
  type JiraCredentials,
} from '@agentboard/adapter-jira';
import {
  JiraIssueIdentitySchema,
  JiraIssuePatchSchema,
  JiraIssueRevisionSchema,
  type JiraIssueIdentity,
  type JiraIssuePatch,
  type JiraIssueRevision,
} from '@agentboard/contracts';
import {
  ValidationError,
  markPublishCompleted,
  markPublishFailed,
  type CollaborativeEditPorts,
} from '@agentboard/core';
import {
  claimOutboxJobs as defaultClaimOutboxJobs,
  createPostgresCollaborativeEditUnitOfWork,
  getProjectIntegrationCredentials as defaultGetProjectIntegrationCredentials,
  listEnabledProjectIntegrationsByProvider as defaultListEnabledProjectIntegrationsByProvider,
  markOutboxJobFailed as defaultMarkOutboxJobFailed,
  markOutboxJobSucceeded as defaultMarkOutboxJobSucceeded,
  type ClaimOutboxJobsInput,
  type OutboxJob,
} from '@agentboard/core/infra';

const PRODUCT_RESET_OUTBOX_KINDS = ['jira_workspace_link', 'jira_issue_update'] as const;
type ProductResetOutboxKind = (typeof PRODUCT_RESET_OUTBOX_KINDS)[number];

/** A safe, deliberately small runtime surface for the worker and its tests. */
export interface ProductResetOutboxDependencies {
  workerId?: string;
  leaseSeconds?: number;
  limit?: number;
  now?: () => Date;
  claimOutboxJobs?: typeof defaultClaimOutboxJobs;
  markOutboxJobSucceeded?: typeof defaultMarkOutboxJobSucceeded;
  markOutboxJobFailed?: typeof defaultMarkOutboxJobFailed;
  listEnabledProjectIntegrationsByProvider?: typeof defaultListEnabledProjectIntegrationsByProvider;
  getProjectIntegrationCredentials?: typeof defaultGetProjectIntegrationCredentials;
  upsertJiraWorkspaceLink?: typeof upsertJiraWorkspaceLink;
  applyJiraIssuePatch?: typeof applyJiraIssuePatch;
  completePublish?: (input: {
    projectId: string;
    sessionId: string;
    publicationJobId: string;
    publishedRevision: JiraIssueRevision;
  }) => Promise<void>;
  failPublish?: (input: {
    projectId: string;
    sessionId: string;
    publicationJobId: string;
    reason: string;
  }) => Promise<void>;
}

type ResolvedJiraIntegration = JiraCredentials;

interface ProductResetOutboxRuntime {
  readonly workerId: string;
  readonly leaseSeconds: number;
  readonly limit: number;
  readonly now: () => Date;
  readonly claim: typeof defaultClaimOutboxJobs;
  readonly markSucceeded: typeof defaultMarkOutboxJobSucceeded;
  readonly markFailed: typeof defaultMarkOutboxJobFailed;
  readonly resolveIntegration: (job: OutboxJob) => Promise<ResolvedJiraIntegration>;
  readonly upsertLink: typeof upsertJiraWorkspaceLink;
  readonly applyPatch: typeof applyJiraIssuePatch;
  readonly completePublish: NonNullable<ProductResetOutboxDependencies['completePublish']>;
  readonly failPublish: NonNullable<ProductResetOutboxDependencies['failPublish']>;
}

class ProductResetOutboxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProductResetOutboxError';
  }
}

class ProductResetOutboxFenceLostError extends Error {
  constructor(jobId: string) {
    super(`product-reset outbox job '${jobId}' lost its lease fence before acknowledgement`);
    this.name = 'ProductResetOutboxFenceLostError';
  }
}

function nonEmpty(value: string | null, name: string): string {
  if (value === null || value.trim().length === 0) {
    throw new ProductResetOutboxError(`product-reset outbox ${name} is missing`);
  }
  return value;
}

function parseWorkspaceLinkPayload(job: OutboxJob): {
  jiraIssue: JiraIssueIdentity;
  workspaceUrl: string;
} {
  const payload = job.payload as Record<string, unknown>;
  const issue = JiraIssueIdentitySchema.safeParse(payload['jiraIssue']);
  const workspaceUrl = payload['workspaceUrl'];
  let validWorkspaceUrl = false;
  if (typeof workspaceUrl === 'string') {
    try {
      const parsed = new URL(workspaceUrl);
      validWorkspaceUrl = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      validWorkspaceUrl = false;
    }
  }
  if (!issue.success || typeof workspaceUrl !== 'string' || !validWorkspaceUrl) {
    throw new ProductResetOutboxError('invalid Jira workspace-link payload');
  }
  return { jiraIssue: issue.data, workspaceUrl };
}

function parseIssueUpdatePayload(job: OutboxJob): {
  jiraIssue: JiraIssueIdentity;
  patch: JiraIssuePatch;
  expectedRevision: JiraIssueRevision;
} {
  const payload = job.payload as Record<string, unknown>;
  const issue = JiraIssueIdentitySchema.safeParse(payload['jiraIssue']);
  const patch = JiraIssuePatchSchema.safeParse(payload['patch']);
  const expectedRevision = JiraIssueRevisionSchema.safeParse({
    revision: job.jiraBaseRevision,
    hash: job.jiraBaseHash,
  });
  if (!issue.success || !patch.success || !expectedRevision.success) {
    throw new ProductResetOutboxError('invalid Jira issue-update payload or base revision');
  }
  return {
    jiraIssue: issue.data,
    patch: patch.data,
    expectedRevision: expectedRevision.data,
  };
}

function assertClaimedJob(job: OutboxJob, kind: ProductResetOutboxKind, workerId: string, now: Date): void {
  if (job.kind !== kind || job.status !== 'running') {
    throw new ProductResetOutboxError(`claimed product-reset job '${job.id}' is not running ${kind}`);
  }
  if (job.leaseOwner !== workerId || job.fenceToken === null || job.fenceToken.trim().length === 0) {
    throw new ProductResetOutboxError(`claimed product-reset job '${job.id}' has no valid lease fence`);
  }
  if (job.leaseExpiresAt === null || job.leaseExpiresAt.getTime() <= now.getTime()) {
    throw new ProductResetOutboxError(`claimed product-reset job '${job.id}' lease has expired`);
  }
  if (job.executionSessionId !== null || job.collaborativeEditSessionId === null) {
    throw new ProductResetOutboxError(`product-reset job '${job.id}' has an invalid session scope`);
  }
}

function sanitizeMessage(error: unknown): string {
  let message: string;
  if (error instanceof JiraProviderError || error instanceof JiraIssueRevisionConflictError || error instanceof ValidationError || error instanceof ProductResetOutboxError) {
    message = error.message;
  } else {
    message = 'product-reset Jira outbox delivery failed';
  }
  return message
    .replace(/(authorization|password|api[-_]?token|secret|credential|body)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .slice(0, 500);
}

function isRetryable(error: unknown): boolean {
  return error instanceof JiraProviderError
    ? error.retryable
    : (error as { retryable?: unknown } | null)?.retryable === true;
}

function createPolicyPorts(pool: Pool, now: () => Date): CollaborativeEditPorts {
  return {
    unitOfWork: createPostgresCollaborativeEditUnitOfWork(pool),
    jira: {
      readIssue: async () => {
        throw new Error('Jira read-through is not used while completing an outbox publication');
      },
    },
    clock: { now },
    ids: { next: randomUUID },
    workspaceUrls: {
      create: ({ projectId, sessionId }) => `/projects/${encodeURIComponent(projectId)}/collaborative-edit-sessions/${encodeURIComponent(sessionId)}`,
    },
  };
}

function buildRuntime(pool: Pool, dependencies: ProductResetOutboxDependencies): ProductResetOutboxRuntime {
  const now = dependencies.now ?? (() => new Date());
  const listIntegrations = dependencies.listEnabledProjectIntegrationsByProvider ?? defaultListEnabledProjectIntegrationsByProvider;
  const getCredentials = dependencies.getProjectIntegrationCredentials ?? defaultGetProjectIntegrationCredentials;
  return {
    workerId: dependencies.workerId ?? `product-reset-outbox:${randomUUID()}`,
    leaseSeconds: dependencies.leaseSeconds ?? 60,
    limit: dependencies.limit ?? 20,
    now,
    claim: dependencies.claimOutboxJobs ?? defaultClaimOutboxJobs,
    markSucceeded: dependencies.markOutboxJobSucceeded ?? defaultMarkOutboxJobSucceeded,
    markFailed: dependencies.markOutboxJobFailed ?? defaultMarkOutboxJobFailed,
    resolveIntegration: async (job) => {
      const integrations = await listIntegrations(pool, 'jira');
      const integration = integrations.find(candidate =>
        candidate.id === job.integrationId && candidate.enabled && candidate.project.id === job.projectId
      );
      if (!integration) throw new ProductResetOutboxError('no enabled Jira integration for product-reset outbox job');
      const credentials = await getCredentials(pool, integration.id);
      if (credentials === null) throw new ProductResetOutboxError('Jira integration has no credentials');
      return credentials;
    },
    upsertLink: dependencies.upsertJiraWorkspaceLink ?? upsertJiraWorkspaceLink,
    applyPatch: dependencies.applyJiraIssuePatch ?? applyJiraIssuePatch,
    completePublish: dependencies.completePublish ?? (async (input) => {
      const result = await markPublishCompleted(createPolicyPorts(pool, now), input);
      if (!result.ok) throw new ProductResetOutboxError(`publication completion rejected: ${result.error.code}`);
    }),
    failPublish: dependencies.failPublish ?? (async (input) => {
      const result = await markPublishFailed(createPolicyPorts(pool, now), input);
      if (!result.ok) throw new ProductResetOutboxError(`publication failure rejected: ${result.error.code}`);
    }),
  };
}

async function markDeliveryFailed(
  pool: Pool,
  runtime: ProductResetOutboxRuntime,
  job: OutboxJob,
  error: unknown,
): Promise<void> {
  if (job.leaseOwner !== runtime.workerId || job.fenceToken === null) return;
  const failed = await runtime.markFailed(pool, {
    projectId: job.projectId,
    jobId: job.id,
    workerId: runtime.workerId,
    fenceToken: job.fenceToken,
    error: sanitizeMessage(error),
    retryable: isRetryable(error),
  });
  if (failed === null) throw new ProductResetOutboxFenceLostError(job.id);
  if (failed?.kind === 'jira_issue_update' && failed.status === 'dead_letter') {
    const sessionId = nonEmpty(failed.collaborativeEditSessionId, 'publication session id');
    await runtime.failPublish({
      projectId: failed.projectId,
      sessionId,
      publicationJobId: failed.id,
      reason: sanitizeMessage(error),
    });
  }
}

async function processClaimedJob(
  pool: Pool,
  runtime: ProductResetOutboxRuntime,
  job: OutboxJob,
): Promise<void> {
  const kind = job.kind as ProductResetOutboxKind;
  try {
    if (!PRODUCT_RESET_OUTBOX_KINDS.includes(kind)) return;
    assertClaimedJob(job, kind, runtime.workerId, runtime.now());
    const credentials = await runtime.resolveIntegration(job);
    if (kind === 'jira_workspace_link') {
      const payload = parseWorkspaceLinkPayload(job);
      const sessionId = nonEmpty(job.collaborativeEditSessionId, 'workspace-link session id');
      const linked = await runtime.upsertLink({
        identity: payload.jiraIssue,
        credentials,
        sessionId,
        workspaceUrl: payload.workspaceUrl,
      });
      const acknowledged = await runtime.markSucceeded(pool, {
        projectId: job.projectId,
        jobId: job.id,
        workerId: runtime.workerId,
        fenceToken: nonEmpty(job.fenceToken, 'workspace-link fence token'),
        result: { globalId: linked.globalId, workspaceUrl: linked.workspaceUrl },
      });
      if (acknowledged === null) throw new ProductResetOutboxFenceLostError(job.id);
      return;
    }

    const payload = parseIssueUpdatePayload(job);
    const sessionId = nonEmpty(job.collaborativeEditSessionId, 'publication session id');
    let applied: ApplyJiraIssuePatchResult;
    try {
      applied = await runtime.applyPatch({
        identity: payload.jiraIssue,
        credentials,
        expectedRevision: payload.expectedRevision,
        patch: payload.patch,
      });
    } catch (error) {
      await markDeliveryFailed(pool, runtime, job, error);
      return;
    }
    // The returned snapshot is the only authoritative post-update revision. It
    // is recorded before the outbox row is acknowledged, making crashes safely
    // replay as already_completed/already_applied.
    try {
      await runtime.completePublish({
        projectId: job.projectId,
        sessionId,
        publicationJobId: job.id,
        publishedRevision: applied.snapshot.revision,
      });
    } catch (error) {
      await markDeliveryFailed(pool, runtime, job, error);
      return;
    }
    const acknowledged = await runtime.markSucceeded(pool, {
      projectId: job.projectId,
      jobId: job.id,
      workerId: runtime.workerId,
      fenceToken: nonEmpty(job.fenceToken, 'Jira update fence token'),
      result: { outcome: applied.outcome },
      resultJiraRevision: applied.snapshot.revision.revision,
      resultJiraHash: applied.snapshot.revision.hash,
    });
    if (acknowledged === null) throw new ProductResetOutboxFenceLostError(job.id);
  } catch (error) {
    if (error instanceof ProductResetOutboxFenceLostError) throw error;
    await markDeliveryFailed(pool, runtime, job, error);
  }
}

/** Claims and processes only the two Jira effects owned by CollaborativeEdit. */
export async function processDueProductResetOutboxJobs(
  pool: Pool,
  dependencies: ProductResetOutboxDependencies = {},
): Promise<void> {
  const runtime = buildRuntime(pool, dependencies);
  for (const kind of PRODUCT_RESET_OUTBOX_KINDS) {
    const input: ClaimOutboxJobsInput = {
      kind,
      workerId: runtime.workerId,
      limit: runtime.limit,
      leaseSeconds: runtime.leaseSeconds,
    };
    const jobs = await runtime.claim(pool, input);
    for (const job of jobs) await processClaimedJob(pool, runtime, job);
  }
}
