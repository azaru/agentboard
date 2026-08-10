import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import {
  AgentJobClaimContextSchema,
  AgentJobSchema,
  type AgentJob,
  AgentJobCompleteResponseSchema,
  AgentJobFailResponseSchema,
  AgentJobHeartbeatResponseSchema,
  AgentJobResultSchema,
  CollaborativeEditApprovalResultSchema,
  CollaborativeEditProposalSchema,
  CollaborativeEditSessionDetailSchema,
  CollaborativeEditSessionPublicSchema,
  ConversationTurnSchema,
  ExecutionSessionSchema,
  JiraIssueRevisionSchema,
  RunnerPairingCreatedSchema,
  RunnerPairingExchangeResultSchema,
  type AgentJobClaimContext,
  type CollaborativeEditSessionDetail,
  type CollaborativeEditSessionPublic,
  type ExecutionSession,
  type RepositoryMappingInput,
  type RepositoryIdentity,
  type RunnerCapability,
  type JiraIssueIdentity,
  type JiraIssueLocator,
  type JiraIssueSnapshot,
  type JiraIssueRevision,
} from '@agentboard/contracts';
import {
  answerQuestion,
  approveProposal,
  claimAgentJob as claimCollaborativeJob,
  completeAgentJob as completeCollaborativeJob,
  startCollaborativeEdit,
} from '@agentboard/core';
import {
  createPostgresCollaborativeEditUnitOfWork,
  getProjectIntegrationCredentials,
  listEnabledProjectIntegrationsByProvider,
  getAgentJob,
  markAgentJobFailed,
  heartbeatAgentJob,
} from '@agentboard/core/infra';
import { readJiraIssueSnapshot } from '@agentboard/adapter-jira';
import { readConfluencePages } from '@agentboard/adapter-confluence';
import { readGitHubRepositoryIdentity } from '@agentboard/adapter-github-prs';
import type { ProductResetHttpService } from './productResetService.js';
import { ProductResetHttpError } from './productResetService.js';
import {
  capabilityAllows,
  claimExecutionJob,
  completeExecutionJob,
  createExecution,
  createPairing,
  exchangePairing,
  getAuthenticatedRunner,
  getConversation,
  getExecution,
  getOpenJobId,
  getSessionIssue,
  failExecutionContextJob,
  failJob,
  getSessionRow,
  heartbeatRunner,
  listExecutions,
  listRepositories,
  listRunners,
  listSessionRows,
  runnerCapabilityAllows,
  type ExecutionReadRow,
  type SessionReadRow,
  upsertRepository,
} from './productResetPostgres.js';

export interface ProductResetJiraReader {
  readIssue(input: { projectId: string; locator: JiraIssueLocator }): Promise<{ integrationId: string; snapshot: JiraIssueSnapshot }>;
}

export interface ProductResetContextReader {
  readConfluence(input: { projectId: string; issue: JiraIssueIdentity; sessionId: string }): Promise<AgentJobClaimContext['confluenceInputs']>;
  readRepositories(input: { projectId: string; sessionId: string }): Promise<AgentJobClaimContext['repositories']>;
}

export interface ProductResetServiceDependencies {
  pool: Pool;
  workspaceBaseUrl: string;
  jira?: ProductResetJiraReader;
  context?: Partial<ProductResetContextReader>;
}

function safeError(code: ConstructorParameters<typeof ProductResetHttpError>[0], message: string): never {
  throw new ProductResetHttpError(code, message);
}

function asDomainResult<T>(result: { ok: true; value: T } | { ok: false; error: { code?: string } }): T {
  if (result.ok) return result.value;
  const code = result.error.code;
  if (code === 'session_not_found' || code === 'job_not_found') safeError('not_found', 'Product-reset resource was not found');
  if (code === 'base_revision_conflict' || code === 'jira_issue_mismatch') safeError('jira_revision_conflict', 'The Jira issue changed while this operation was running');
  if (code === 'stale_fence') safeError('stale_fence', 'The worker lease is stale');
  safeError('conflict', 'The product-reset operation is not valid in its current state');
}

function normalizeSiteUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  try {
    const url = new URL(value.trim());
    return url.hostname.toLowerCase().endsWith('.atlassian.net')
      ? url.origin
      : `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

function configSiteUrl(config: Record<string, unknown>): string | null {
  return normalizeSiteUrl(config.siteUrl ?? config.baseUrl ?? config.url);
}

function requestedGitHubFullName(locator: RepositoryMappingInput['repository']): string {
  if (locator.fullName) return locator.fullName;
  if (locator.owner && locator.name) return `${locator.owner}/${locator.name}`;
  safeError('conflict', 'A GitHub repository locator must include fullName or owner and name');
}

function configuredGitHubFullName(config: Record<string, unknown>): string | null {
  return typeof config.repository === 'string' && config.repository.trim()
    ? config.repository.trim()
    : null;
}

export interface GitHubIntegrationSelectionCandidate {
  readonly id: string;
  readonly projectId: string;
  readonly config: Record<string, unknown>;
}

/**
 * Selects one enabled project GitHub connection without treating a browser
 * locator as a persisted identity. A configured repository is only a routing
 * hint; the provider adapter still verifies and returns the canonical repo.
 */
export function selectGitHubIntegration(
  candidates: readonly GitHubIntegrationSelectionCandidate[],
  locator: RepositoryMappingInput['repository'],
): GitHubIntegrationSelectionCandidate {
  if (candidates.length === 0) safeError('not_found', 'No enabled GitHub integration is configured for this project');
  const requestedFullName = requestedGitHubFullName(locator).toLowerCase();
  const matchingRepository = candidates.filter(candidate => {
    const configured = configuredGitHubFullName(candidate.config);
    return configured !== null && configured.toLowerCase() === requestedFullName;
  });
  if (matchingRepository.length > 1 || (matchingRepository.length === 0 && candidates.length > 1)) {
    safeError('conflict', 'Multiple enabled GitHub integrations match this repository');
  }
  return (matchingRepository[0] ?? candidates[0])!;
}

function contractJob(job: { id: string; projectId: string; status: string; payload: unknown; result: unknown; attempts: number; createdAt: Date; updatedAt: Date }): AgentJob {
  const parsed = AgentJobSchema.safeParse({
    id: job.id,
    projectId: job.projectId,
    status: job.status,
    payload: job.payload,
    result: job.result,
    attempts: job.attempts,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  });
  if (!parsed.success) safeError('conflict', 'Persisted agent job is invalid');
  return parsed.data;
}

function assertRequestedCapabilities(
  authScopes: readonly string[],
  capabilities: readonly RunnerCapability[] | undefined,
): void {
  if (!capabilities) return;
  if (capabilities.length === 0) safeError('forbidden', 'Worker capability scope is empty');
  if (capabilities.some(capability => !capabilityAllows(authScopes, capability.kind))) {
    safeError('forbidden', 'Requested runner capabilities exceed the token scope');
  }
}

function toProposal(row: SessionReadRow): CollaborativeEditSessionDetail['proposal'] {
  if (row.proposed_patch === null || row.proposal_id === null ||
      row.proposed_against_jira_revision === null || row.proposed_against_jira_hash === null ||
      row.proposal_created_at === null) return null;
  const parsed = CollaborativeEditProposalSchema.safeParse({
    proposalId: row.proposal_id,
    baseRevision: { revision: row.proposed_against_jira_revision, hash: row.proposed_against_jira_hash },
    patch: row.proposed_patch,
    ...(row.proposed_rationale === null ? {} : { rationale: row.proposed_rationale }),
    evidence: row.proposed_evidence,
    createdAt: row.proposal_created_at.toISOString(),
  });
  if (!parsed.success) safeError('conflict', 'Persisted Jira proposal is invalid');
  return parsed.data;
}

function identityFromIssueRow(row: NonNullable<Awaited<ReturnType<typeof getSessionIssue>>>): JiraIssueIdentity {
  return { provider: 'jira', siteUrl: row.site_url, projectKey: row.project_key, issueKey: row.external_key, issueId: row.external_id };
}

function locatorFromIdentity(identity: JiraIssueIdentity): JiraIssueLocator {
  return {
    provider: 'jira',
    siteUrl: identity.siteUrl,
    projectKey: identity.projectKey,
    issueKey: identity.issueKey,
    issueId: identity.issueId,
  };
}

export function createProductResetHttpService(deps: ProductResetServiceDependencies): ProductResetHttpService {
  const pool = deps.pool;
  let workspaceRoot: string;
  try {
    const parsedWorkspaceBase = new URL(deps.workspaceBaseUrl);
    if (parsedWorkspaceBase.protocol !== 'http:' && parsedWorkspaceBase.protocol !== 'https:') throw new Error('unsupported protocol');
    const path = parsedWorkspaceBase.pathname.replace(/\/+$/, '');
    workspaceRoot = `${parsedWorkspaceBase.origin}${path.endsWith('/ui') ? path : `${path}/ui`}`;
  } catch {
    throw new Error('workspaceBaseUrl must be an absolute HTTP(S) URL');
  }
  const uow = createPostgresCollaborativeEditUnitOfWork(pool);

  const jira: ProductResetJiraReader = deps.jira ?? {
    async readIssue(input) {
      const integrations = await listEnabledProjectIntegrationsByProvider(pool, 'jira');
      const candidates = [];
      for (const integration of integrations) {
        if (integration.projectId !== input.projectId) continue;
        if (configSiteUrl(integration.config) === normalizeSiteUrl(input.locator.siteUrl)) {
          candidates.push(integration);
          continue;
        }
        if (configSiteUrl(integration.config) === null) {
          const credentials = await getProjectIntegrationCredentials(pool, integration.id);
          if (normalizeSiteUrl(credentials?.baseUrl) === normalizeSiteUrl(input.locator.siteUrl)) candidates.push(integration);
        }
      }
      if (candidates.length === 0) safeError('not_found', 'No enabled Jira integration matches this site');
      if (candidates.length > 1) safeError('conflict', 'Multiple enabled Jira integrations match this site');
      const integration = candidates[0]!;
      const credentials = await getProjectIntegrationCredentials(pool, integration.id);
      if (!credentials) safeError('forbidden', 'Jira integration credentials are unavailable');
      try {
        const snapshot = await readJiraIssueSnapshot({ locator: input.locator, credentials });
        return { integrationId: integration.id, snapshot };
      } catch {
        safeError('conflict', 'Jira issue could not be read');
      }
    },
  };
  const context: ProductResetContextReader = {
    readConfluence: deps.context?.readConfluence ?? (async ({ projectId }) => {
      const integrations = await listEnabledProjectIntegrationsByProvider(pool, 'confluence');
      const candidates = integrations.filter(integration => integration.projectId === projectId);
      if (candidates.length === 0) return [];
      if (candidates.length > 1) safeError('conflict', 'Multiple enabled Confluence integrations are configured for this project');
      const integration = candidates[0]!;
      const rawSelections = integration.config['readThroughPages'] ?? integration.config['pages'];
      if (!Array.isArray(rawSelections) || rawSelections.length === 0) return [];
      const selections = rawSelections.flatMap(selection => {
        if (typeof selection !== 'object' || selection === null || Array.isArray(selection)) return [];
        const value = selection as Record<string, unknown>;
        if (typeof value.pageId !== 'string' || value.pageId.trim().length === 0) return [];
        return [{ pageId: value.pageId, ...(typeof value.pageUrl === 'string' ? { pageUrl: value.pageUrl } : {}) }];
      });
      if (selections.length !== rawSelections.length) safeError('conflict', 'Confluence read-through selections are invalid');
      const credentials = await getProjectIntegrationCredentials(pool, integration.id);
      if (!credentials) safeError('forbidden', 'Confluence integration credentials are unavailable');
      try {
        return await readConfluencePages({ credentials, pages: selections });
      } catch {
        safeError('conflict', 'Confluence context could not be read');
      }
    }),
    readRepositories: deps.context?.readRepositories ?? (async ({ projectId }) => {
      const repositories = await listRepositories(pool, { projectId, enabledOnly: true });
      return repositories.map(repository => ({ repository: repository.repository, mappingKey: repository.mappingKey }));
    }),
  };
  const ports = {
    unitOfWork: uow,
    jira,
    clock: { now: () => new Date() },
    ids: { next: () => randomUUID() },
    workspaceUrls: { create: ({ projectId, sessionId }: { projectId: string; sessionId: string }) => `${workspaceRoot}/projects/${encodeURIComponent(projectId)}/collaborative-edits/${encodeURIComponent(sessionId)}` },
  };

  async function publicSession(row: SessionReadRow, issue: JiraIssueIdentity, snapshot?: JiraIssueSnapshot, readThrough = true): Promise<CollaborativeEditSessionPublic> {
    const currentRevision = snapshot?.revision ?? (readThrough
      ? (await jira.readIssue({ projectId: row.project_id, locator: locatorFromIdentity(issue) })).snapshot.revision
      : { revision: row.current_jira_revision, hash: row.current_jira_hash });
    const parsed = CollaborativeEditSessionPublicSchema.safeParse({
      id: row.id, projectId: row.project_id, stage: row.stage, status: row.status,
      jiraIssue: issue, jiraRevision: currentRevision,
      workspaceUrl: ports.workspaceUrls.create({ projectId: row.project_id, sessionId: row.id }),
      activeJobId: await getOpenJobId(pool, row.project_id, row.id),
      openQuestionId: row.active_question_id,
      createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(),
    });
    if (!parsed.success) safeError('conflict', 'Persisted collaborative-edit session is invalid');
    return parsed.data;
  }

  async function detail(row: SessionReadRow, issue: JiraIssueIdentity, snapshot?: JiraIssueSnapshot): Promise<CollaborativeEditSessionDetail> {
    const current = snapshot ?? (await jira.readIssue({ projectId: row.project_id, locator: locatorFromIdentity(issue) })).snapshot;
    const conversation = await getConversation(pool, row.project_id, row.id);
    const proposal = toProposal(row);
    const parsed = CollaborativeEditSessionDetailSchema.safeParse({
      ...(await publicSession(row, issue, current)),
      currentIssue: current,
      conversation,
      evidence: [...conversation.flatMap(turn => turn.kind === 'question' ? turn.evidence : []), ...(proposal?.evidence ?? [])],
      proposal,
      failure: row.last_publish_error,
    });
    if (!parsed.success) safeError('conflict', 'Persisted collaborative-edit workspace is invalid');
    return parsed.data;
  }

  async function sessionData(projectId: string, sessionId: string): Promise<{ row: SessionReadRow; issue: JiraIssueIdentity }> {
    const row = await getSessionRow(pool, projectId, sessionId);
    if (!row) safeError('not_found', 'Collaborative-edit session was not found');
    const issueRow = await getSessionIssue(pool, projectId, row.jira_work_item_id);
    if (!issueRow) safeError('not_found', 'Collaborative-edit Jira issue was not found');
    return { row, issue: identityFromIssueRow(issueRow) };
  }

  async function assertWorker(input: { projectId: string; apiKeyId: string; capabilities: readonly string[]; jobId?: string; leaseOwnerId?: string }) {
    if (input.capabilities.length === 0) safeError('forbidden', 'Worker capability scope is empty');
    const runner = await getAuthenticatedRunner(pool, { projectId: input.projectId, apiKeyId: input.apiKeyId });
    if (!runner) safeError('forbidden', 'Worker token is not paired with an active runner');
    const job = input.jobId ? await getAgentJob(pool, { projectId: input.projectId, jobId: input.jobId }) : null;
    if (job && !capabilityAllows(input.capabilities, job.payload.primitive)) safeError('forbidden', 'Worker token cannot operate this job');
    if (job && !runnerCapabilityAllows(runner.capabilities, job.payload.primitive, job.payload.stage)) safeError('forbidden', 'Runner registration cannot operate this job stage');
    if (job && input.leaseOwnerId !== undefined && input.leaseOwnerId !== runner.registration.id) safeError('forbidden', 'Lease owner does not match the paired runner');
    return { runner, job };
  }

  async function assertProject(projectId: string): Promise<void> {
    const result = await pool.query<{ id: string }>('SELECT id FROM projects WHERE id = $1 LIMIT 1', [projectId]);
    if (!result.rows[0]) safeError('not_found', 'Project was not found');
  }

  async function claimContext(job: AgentJob, projectId: string): Promise<AgentJobClaimContext> {
    const issueRow = job.payload.primitive === 'collaborative_edit'
      ? await (async () => {
        const session = await getSessionRow(pool, projectId, job.payload.sessionId);
        if (!session) return null;
        return getSessionIssue(pool, projectId, session.jira_work_item_id);
      })()
      : await (async () => {
        const session = await getExecution(pool, projectId, job.payload.sessionId);
        if (!session) return null;
        return getSessionIssue(pool, projectId, session.jira_work_item_id);
      })();
    if (!issueRow) safeError('not_found', 'Job subject was not found');
    const issue = identityFromIssueRow(issueRow);
    const read = await jira.readIssue({ projectId, locator: locatorFromIdentity(issue) });
    const conversation = job.payload.primitive === 'collaborative_edit'
      ? await getConversation(pool, projectId, job.payload.sessionId)
      : [];
    const repositories = await context.readRepositories({ projectId, sessionId: job.payload.sessionId });
    const confluenceInputs = await context.readConfluence({ projectId, issue, sessionId: job.payload.sessionId });
    const parsed = AgentJobClaimContextSchema.safeParse({
      jiraIssue: read.snapshot,
      conversation,
      repositories,
      confluenceInputs,
      evidence: conversation.flatMap(turn => turn.kind === 'question' ? turn.evidence : []),
    });
    if (!parsed.success) safeError('conflict', 'The runner context is invalid');
    return parsed.data;
  }

  return {
    async createCollaborativeEditSession(input) {
      const result = asDomainResult(await startCollaborativeEdit(ports, {
        projectId: input.projectId, createdBy: input.actor.id, stage: input.input.stage,
        jiraIssue: input.input.jiraIssue, idempotencyKey: input.input.idempotencyKey,
      }));
      const row = await sessionData(input.projectId, result.session.id);
      return publicSession(row.row, row.issue, undefined, false);
    },
    async listCollaborativeEditSessions(input) {
      const rows = await listSessionRows(pool, input.projectId, input.filter);
      return Promise.all(rows.map(async row => {
        const issueRow = await getSessionIssue(pool, input.projectId, row.jira_work_item_id);
        if (!issueRow) safeError('not_found', 'Collaborative-edit Jira issue was not found');
        return publicSession(row, identityFromIssueRow(issueRow), undefined, false);
      }));
    },
    async getCollaborativeEditSession(input) {
      const session = await sessionData(input.projectId, input.sessionId);
      return publicSession(session.row, session.issue, undefined, false);
    },
    async getCollaborativeEditWorkspace(input) {
      const session = await sessionData(input.projectId, input.sessionId);
      return detail(session.row, session.issue);
    },
    async answerCollaborativeEditQuestion(input) {
      asDomainResult(await answerQuestion(ports, {
        projectId: input.projectId, sessionId: input.sessionId, questionId: input.input.questionId,
        answer: input.input.answer, author: input.actor.id, idempotencyKey: input.input.idempotencyKey,
      }));
      const session = await sessionData(input.projectId, input.sessionId);
      return detail(session.row, session.issue);
    },
    async approveCollaborativeEdit(input) {
      const domainResult = await approveProposal(ports, {
        projectId: input.projectId, sessionId: input.sessionId,
        proposalId: input.input.proposalId, expectedRevision: input.input.expectedRevision,
        idempotencyKey: input.input.idempotencyKey,
      });
      if (!domainResult.ok) {
        if (domainResult.error.code === 'base_revision_conflict') {
          const expectedRevision = JiraIssueRevisionSchema.safeParse(domainResult.error.expected);
          const actualRevision = JiraIssueRevisionSchema.safeParse(domainResult.error.actual);
          if (expectedRevision.success && actualRevision.success) {
            return CollaborativeEditApprovalResultSchema.parse({
              outcome: 'conflict', sessionId: input.sessionId, status: 'draft_ready',
              expectedRevision: expectedRevision.data, actualRevision: actualRevision.data,
            });
          }
        }
        return asDomainResult(domainResult);
      }
      const result = domainResult.value;
      if (result.kind === 'already_completed' || result.kind === 'already_publishing') {
        const outboxJobId = result.session.publication?.jobId ?? result.session.lastPublishedApproval?.publication.jobId;
        if (!outboxJobId) safeError('conflict', 'Completed approval is missing publication metadata');
        return CollaborativeEditApprovalResultSchema.parse({
          outcome: 'accepted', sessionId: input.sessionId, status: 'publishing',
          outboxJobId,
          publishedAgainst: input.input.expectedRevision,
        });
      }
      return CollaborativeEditApprovalResultSchema.parse({
        outcome: 'accepted', sessionId: input.sessionId, status: 'publishing',
        outboxJobId: result.publicationJobId, publishedAgainst: input.input.expectedRevision,
      });
    },
    async createRunnerPairing(input) {
      await assertProject(input.projectId);
      return RunnerPairingCreatedSchema.parse(await createPairing(pool, {
        projectId: input.projectId, createdBy: input.actor.id, name: input.input.name,
        expiresAt: new Date(Date.now() + (input.input.expiresInSeconds ?? 900) * 1000),
      }));
    },
    async exchangeRunnerPairing(input) {
      return RunnerPairingExchangeResultSchema.parse(await exchangePairing(pool, input.input));
    },
    async listRunners(input) {
      return listRunners(pool, input.projectId);
    },
    async heartbeatRunner(input) {
      const authenticated = await getAuthenticatedRunner(pool, { projectId: input.projectId, apiKeyId: input.apiKeyId, runnerId: input.runnerId });
      if (!authenticated) safeError('forbidden', 'Runner token does not own this registration');
      assertRequestedCapabilities(input.capabilities, input.input.capabilities);
      if (input.input.capabilities && input.input.capabilities.some(capability =>
        capability.stages.some(stage => !runnerCapabilityAllows(authenticated.capabilities, capability.kind, stage)))) {
        safeError('forbidden', 'Heartbeat capabilities cannot exceed the paired registration');
      }
      const updated = await heartbeatRunner(pool, { projectId: input.projectId, runnerId: input.runnerId, capabilities: input.input.capabilities });
      if (!updated) safeError('not_found', 'Runner registration was not found');
      return updated;
    },
    async registerRepository(input) {
      await assertProject(input.projectId);
      const integrations = await listEnabledProjectIntegrationsByProvider(pool, 'github_prs');
      const candidates = integrations.filter(candidate => candidate.projectId === input.projectId);
      const integration = selectGitHubIntegration(candidates, input.input.repository);
      const credentials = await getProjectIntegrationCredentials(pool, integration.id);
      if (!credentials) safeError('forbidden', 'GitHub integration credentials are unavailable');
      let identity: RepositoryIdentity;
      try {
        identity = await readGitHubRepositoryIdentity({ locator: input.input.repository, credentials });
      } catch {
        safeError('conflict', 'GitHub repository could not be read');
      }
      return upsertRepository(pool, { projectId: input.projectId, integrationId: integration.id, input: input.input, canonicalRepository: identity });
    },
    async listRepositories(input) {
      return listRepositories(pool, input);
    },
    async claimAgentJob(input) {
      const authenticated = await assertWorker({ projectId: input.projectId, apiKeyId: input.apiKeyId, capabilities: input.capabilities });
      const leaseSeconds = input.input.leaseDurationSeconds ?? 300;
      let claim: { job: AgentJob; lease: import('@agentboard/contracts').AgentJobLease } | undefined;
      if (capabilityAllows(input.capabilities, 'collaborative_edit')) {
        const result = asDomainResult(await claimCollaborativeJob(ports, { projectId: input.projectId, ownerId: authenticated.runner.registration.id, leaseDurationMs: leaseSeconds * 1000 }));
        if (result.kind === 'claimed') claim = { job: contractJob(result.job), lease: result.lease };
      }
      if (!claim && capabilityAllows(input.capabilities, 'execution')) {
        const executionClaim = await claimExecutionJob(pool, { projectId: input.projectId, ownerId: authenticated.runner.registration.id, leaseSeconds });
        if (executionClaim) claim = executionClaim;
      }
      if (!claim) return null;
      if (!runnerCapabilityAllows(authenticated.runner.capabilities, claim.job.payload.primitive, claim.job.payload.stage)) {
        if (claim.job.payload.primitive === 'execution') {
          await failExecutionContextJob(pool, { projectId: input.projectId, jobId: claim.job.id, lease: claim.lease, error: 'Runner stage capability mismatch' });
        } else {
          await markAgentJobFailed(pool, { projectId: input.projectId, jobId: claim.job.id, lease: claim.lease, error: 'Runner stage capability mismatch', retryable: true });
        }
        safeError('forbidden', 'Runner registration cannot operate this job stage');
      }
      try {
        return { job: claim.job, lease: claim.lease, context: await claimContext(claim.job, input.projectId) };
      } catch {
        if (claim.job.payload.primitive === 'execution') {
          await failExecutionContextJob(pool, { projectId: input.projectId, jobId: claim.job.id, lease: claim.lease, error: 'Runner context assembly failed' });
        } else {
          await markAgentJobFailed(pool, { projectId: input.projectId, jobId: claim.job.id, lease: claim.lease, error: 'Runner context assembly failed', retryable: true });
        }
        safeError('conflict', 'Runner context could not be assembled');
      }
    },
    async heartbeatAgentJob(input) {
      const known = await assertWorker({ projectId: input.projectId, apiKeyId: input.apiKeyId, capabilities: input.capabilities, jobId: input.jobId, leaseOwnerId: input.input.lease.ownerId });
      if (!known.job) safeError('not_found', 'Agent job was not found');
      const lease = await heartbeatAgentJob(pool, { projectId: input.projectId, jobId: input.jobId, lease: input.input.lease, extendBySeconds: input.input.extendBySeconds ?? 300 });
      if (!lease) safeError('stale_fence', 'The worker lease is stale');
      return AgentJobHeartbeatResponseSchema.parse({ lease });
    },
    async completeAgentJob(input) {
      const known = await assertWorker({ projectId: input.projectId, apiKeyId: input.apiKeyId, capabilities: input.capabilities, jobId: input.jobId, leaseOwnerId: input.input.lease.ownerId });
      if (!known.job) safeError('not_found', 'Agent job was not found');
      const result = AgentJobResultSchema.parse(input.input.result);
      if (known.job.payload.primitive === 'collaborative_edit') {
        if (result.kind !== 'question' && result.kind !== 'proposal') safeError('conflict', 'Collaborative-edit jobs accept only question or proposal results');
        asDomainResult(await completeCollaborativeJob(ports, { projectId: input.projectId, jobId: input.jobId, lease: input.input.lease, result, }));
        return AgentJobCompleteResponseSchema.parse({ status: 'succeeded', result });
      }
      if (result.kind !== 'execution_completed' && result.kind !== 'execution_failed') {
        safeError('conflict', 'Execution jobs accept only execution results');
      }
      const completed = await completeExecutionJob(pool, { projectId: input.projectId, jobId: input.jobId, lease: input.input.lease, result });
      if (!completed) safeError('stale_fence', 'The worker lease is stale');
      return AgentJobCompleteResponseSchema.parse({ status: 'succeeded', result });
    },
    async failAgentJob(input) {
      const known = await assertWorker({ projectId: input.projectId, apiKeyId: input.apiKeyId, capabilities: input.capabilities, jobId: input.jobId, leaseOwnerId: input.input.lease.ownerId });
      if (!known.job) safeError('not_found', 'Agent job was not found');
      const failed = await failJob(pool, { projectId: input.projectId, jobId: input.jobId, lease: input.input.lease, error: 'Agent job failed', retryable: input.input.retryable });
      if (!failed) safeError('stale_fence', 'The worker lease is stale');
      return AgentJobFailResponseSchema.parse({ status: 'failed', error: 'Agent job failed', retryable: input.input.retryable });
    },
    async createExecutionSession(input) {
      await assertProject(input.projectId);
      const read = await jira.readIssue({ projectId: input.projectId, locator: locatorFromIdentity(input.input.jiraIssue) });
      const created = await createExecution(pool, { projectId: input.projectId, integrationId: read.integrationId, snapshot: read.snapshot, createdBy: input.actor.id, idempotencyKey: input.input.idempotencyKey });
      const row = await getExecution(pool, input.projectId, created.session.id);
      if (!row) safeError('not_found', 'Execution session could not be reloaded');
      return executionPublic(input.projectId, row, pool);
    },
    async listExecutionSessions(input) {
      const rows = await listExecutions(pool, input.projectId);
      return Promise.all(rows.map(row => executionPublic(input.projectId, row, pool)));
    },
    async getExecutionSession(input) {
      const row = await getExecution(pool, input.projectId, input.sessionId);
      if (!row) safeError('not_found', 'Execution session was not found');
      return executionPublic(input.projectId, row, pool);
    },
  };
}

async function executionPublic(projectId: string, row: ExecutionReadRow, pool: Pool): Promise<ExecutionSession> {
  const issueRow = await getSessionIssue(pool, projectId, row.jira_work_item_id);
  if (!issueRow) safeError('not_found', 'Execution Jira issue was not found');
  const identity = identityFromIssueRow(issueRow);
  const value = {
    id: row.id, projectId, stage: 'implementation' as const, status: row.status,
    jiraIssue: identity,
    jiraRevision: { revision: row.current_jira_revision, hash: row.current_jira_hash },
    activeJobId: (await pool.query<{ id: string }>(`SELECT id FROM agent_jobs WHERE project_id = $1 AND execution_session_id = $2 AND status IN ('queued', 'running') ORDER BY created_at LIMIT 1`, [projectId, row.id])).rows[0]?.id ?? null,
    createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(),
  };
  const parsed = ExecutionSessionSchema.safeParse(value);
  if (!parsed.success) safeError('conflict', 'Persisted execution session is invalid');
  return parsed.data;
}

export type { ProductResetHttpService } from './productResetService.js';
