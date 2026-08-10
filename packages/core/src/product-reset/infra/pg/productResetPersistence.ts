import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import {
  AgentJobSchema,
  ConversationTurnSchema,
  RepositoryMappingSchema,
  RunnerRegistrationSchema,
  type AgentJob,
  type AgentJobLease,
  type ConversationTurn as ContractConversationTurn,
  type RepositoryMapping,
  type RepositoryMappingInput,
  type RepositoryIdentity,
  type RunnerCapability,
  type RunnerPairingExchangeInput,
  type RunnerRegistration,
} from '@agentboard/contracts';
import {
  claimAgentJobs,
  enqueueAgentJobWithOutcome,
  getAgentJob,
  heartbeatAgentJob,
  markAgentJobFailed,
  markAgentJobSucceeded,
} from './agentJobs.js';
import {
  createExecutionSession,
  transitionExecutionSession,
} from './executionSessions.js';
import { createRunnerPairing, exchangeRunnerPairing, hashRunnerPairingCode } from './runnerPairings.js';
import { getRunnerRegistration, getRunnerRegistrationByApiKey, heartbeatRunner as persistRunnerHeartbeat, listRunnerRegistrations } from './runnerRegistrations.js';
import { listConversationTurns } from './conversationTurns.js';
import { listProjectRepositories, upsertProjectRepository } from './projectRepositories.js';
import { upsertJiraWorkItem } from './jiraWorkItems.js';
import { withTransaction } from '../../../db.js';
import type { Db } from '../../../types.js';
import { ProductResetError } from '../../application/productResetService.js';
import { createPostgresCollaborativeEditUnitOfWork } from './collaborativeEditUnitOfWork.js';
import type {
  JiraIssueReadRow,
  ProductResetPersistence,
} from '../../application/persistence.js';

type Queryable = Db;

function date(value: Date | string, label: string): Date {
  const result = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(result.getTime())) throw new Error(`Invalid persisted ${label}`);
  return result;
}

function safeDate(value: Date | string, label: string): string {
  return date(value, label).toISOString();
}

function parseRunner(value: unknown): RunnerRegistration {
  const parsed = RunnerRegistrationSchema.safeParse(value);
  if (!parsed.success) throw new ProductResetError('conflict', 'Persisted runner registration is invalid');
  return parsed.data;
}

function parseJob(value: unknown): AgentJob {
  const parsed = AgentJobSchema.safeParse(value);
  if (!parsed.success) throw new ProductResetError('conflict', 'Persisted agent job is invalid');
  return parsed.data;
}

function parseCapabilities(value: readonly RunnerCapability[]): readonly RunnerCapability[] {
  if (value.length === 0) throw new ProductResetError('conflict', 'Persisted runner has no capabilities');
  return value;
}

function runnerDto(registration: {
  id: string; projectId: string; runnerKey: string; name: string; runnerVersion: string;
  protocolVersion: string; capabilities: readonly RunnerCapability[]; status: 'active' | 'offline' | 'revoked';
  lastSeenAt: Date | null; createdAt: Date; updatedAt: Date;
}): RunnerRegistration {
  return parseRunner({
    id: registration.id, projectId: registration.projectId, runnerKey: registration.runnerKey,
    name: registration.name, runnerVersion: registration.runnerVersion,
    protocolVersion: registration.protocolVersion, capabilities: registration.capabilities,
    status: registration.status,
    lastSeenAt: registration.lastSeenAt === null ? null : safeDate(registration.lastSeenAt, 'runner lastSeenAt'),
    createdAt: safeDate(registration.createdAt, 'runner createdAt'),
    updatedAt: safeDate(registration.updatedAt, 'runner updatedAt'),
  });
}

export interface AuthenticatedRunner {
  registration: RunnerRegistration;
  apiKeyId: string;
  capabilities: readonly RunnerCapability[];
}

export async function getAuthenticatedRunner(
  db: Queryable,
  input: { projectId: string; apiKeyId: string; runnerId?: string },
): Promise<AuthenticatedRunner | null> {
  const registration = input.runnerId
    ? await getRunnerRegistration(db as Db, { projectId: input.projectId, runnerIdOrKey: input.runnerId })
    : await getRunnerRegistrationByApiKey(db as Db, { projectId: input.projectId, apiKeyId: input.apiKeyId });
  if (!registration || registration.status !== 'active' || registration.apiKeyId !== input.apiKeyId) return null;
  const parsed = runnerDto(registration);
  return { registration: parsed, apiKeyId: input.apiKeyId, capabilities: parseCapabilities(parsed.capabilities) };
}

export async function createPairing(
  db: Queryable,
  input: { projectId: string; createdBy: string; name: string; expiresAt: Date },
): Promise<{ pairingId: string; pairingCode: string; expiresAt: string }> {
  const pairingCode = `ab_pair_${randomBytes(32).toString('base64url')}`;
  const pairing = await createRunnerPairing(db as Db, {
    projectId: input.projectId,
    codeHash: hashRunnerPairingCode(pairingCode),
    expiresAt: input.expiresAt,
    createdBy: input.createdBy,
    name: input.name,
  });
  return { pairingId: pairing.id, pairingCode, expiresAt: safeDate(pairing.expiresAt, 'pairing expiresAt') };
}

export async function exchangePairing(
  db: Queryable,
  input: RunnerPairingExchangeInput,
): Promise<{ runner: RunnerRegistration; runnerToken: string }> {
  try {
    const result = await exchangeRunnerPairing(db as Db, {
      codeHash: hashRunnerPairingCode(input.pairingCode),
      runnerKey: input.runnerKey,
      name: input.name,
      runnerVersion: input.runnerVersion,
      protocolVersion: input.protocolVersion,
      capabilities: input.capabilities,
    });
    return { runner: runnerDto(result.runner), runnerToken: result.runnerToken };
  } catch (error) {
    if (error instanceof ProductResetError) throw error;
    const message = error instanceof Error ? error.message : '';
    if (message === 'Runner pairing was not found') throw new ProductResetError('not_found', 'Pairing code was not found');
    if (message === 'Runner pairing has already been consumed') throw new ProductResetError('conflict', 'Pairing code has already been consumed');
    if (message === 'Runner pairing has expired') throw new ProductResetError('conflict', 'Pairing code has expired');
    throw new ProductResetError('conflict', 'Pairing code could not be consumed');
  }
}

export async function listRunners(db: Queryable, projectId: string): Promise<RunnerRegistration[]> {
  const rows = await listRunnerRegistrations(db as Db, projectId);
  return rows.map(runnerDto);
}

export async function heartbeatRunner(
  db: Queryable,
  input: { projectId: string; runnerId: string; capabilities?: readonly RunnerCapability[] },
): Promise<RunnerRegistration | null> {
  const runner = await persistRunnerHeartbeat(db as Db, input);
  if (!runner) return null;
  return runnerDto(runner);
}

function repositoryDto(row: Awaited<ReturnType<typeof listProjectRepositories>>[number]): RepositoryMapping {
  const parsed = RepositoryMappingSchema.safeParse({
    id: row.id, projectId: row.projectId,
    repository: {
      provider: 'github', repositoryId: row.externalId, owner: row.owner, name: row.name,
      fullName: row.fullName, ...(row.webUrl === null ? {} : { webUrl: row.webUrl }),
      ...(row.defaultBranch === null ? {} : { defaultBranch: row.defaultBranch }),
    },
    mappingKey: row.mappingKey, enabled: row.enabled,
    createdAt: safeDate(row.createdAt, 'repository createdAt'), updatedAt: safeDate(row.updatedAt, 'repository updatedAt'),
  });
  if (!parsed.success) throw new ProductResetError('conflict', 'Persisted repository mapping is invalid');
  return parsed.data;
}

export async function upsertRepository(
  db: Queryable,
  input: { projectId: string; integrationId: string; input: RepositoryMappingInput; canonicalRepository: RepositoryIdentity },
): Promise<RepositoryMapping> {
  const repository = input.canonicalRepository;
  const row = await upsertProjectRepository(db as Db, {
    projectId: input.projectId, integrationId: input.integrationId,
    externalId: repository.repositoryId, owner: repository.owner,
    name: repository.name, fullName: repository.fullName,
    webUrl: repository.webUrl ?? null, mappingKey: input.input.mappingKey,
    defaultBranch: repository.defaultBranch ?? null, enabled: input.input.enabled,
  });
  return repositoryDto(row);
}

export async function listRepositories(db: Queryable, input: { projectId: string; enabledOnly?: boolean }): Promise<RepositoryMapping[]> {
  return (await listProjectRepositories(db as Db, input)).map(repositoryDto);
}

export interface SessionReadRow {
  id: string; project_id: string; jira_work_item_id: string;
  stage: 'business_refinement' | 'technical_resolution';
  status: 'queued' | 'agent_working' | 'needs_human' | 'draft_ready' | 'publishing' | 'completed' | 'failed';
  base_jira_revision: string; base_jira_hash: string; current_jira_revision: string; current_jira_hash: string;
  proposed_patch: unknown | null; proposal_id: string | null; proposed_against_jira_revision: string | null;
  proposed_against_jira_hash: string | null; proposed_rationale: string | null; proposed_evidence: unknown;
  proposal_created_at: Date | null; active_question_id: string | null; last_publish_error: string | null;
  created_at: Date; updated_at: Date;
}

export type { SessionReadRow as CollaborativeEditSessionReadRow };

export async function getSessionRow(db: Queryable, projectId: string, sessionId: string): Promise<SessionReadRow | null> {
  const result = await db.query<SessionReadRow>(
    `SELECT id, project_id, jira_work_item_id, stage, status, base_jira_revision, base_jira_hash,
      current_jira_revision, current_jira_hash, proposed_patch, proposal_id,
      proposed_against_jira_revision, proposed_against_jira_hash, proposed_rationale,
      proposed_evidence, proposal_created_at, active_question_id, last_publish_error, created_at, updated_at
      FROM collaborative_edit_sessions WHERE project_id = $1 AND id = $2 LIMIT 1`, [projectId, sessionId],
  );
  return result.rows[0] ?? null;
}

export async function listSessionRows(db: Queryable, projectId: string, filter: {
  jiraIssueId?: string; jiraIssueKey?: string; stage?: string; status?: string;
}): Promise<SessionReadRow[]> {
  const values: unknown[] = [projectId];
  const clauses = ['s.project_id = $1'];
  if (filter.jiraIssueId) clauses.push(`w.external_id = $${values.push(filter.jiraIssueId)}`);
  if (filter.jiraIssueKey) clauses.push(`w.external_key = $${values.push(filter.jiraIssueKey)}`);
  if (filter.stage) clauses.push(`s.stage = $${values.push(filter.stage)}`);
  if (filter.status) clauses.push(`s.status = $${values.push(filter.status)}`);
  const result = await db.query<SessionReadRow>(
    `SELECT s.id, s.project_id, s.jira_work_item_id, s.stage, s.status, s.base_jira_revision, s.base_jira_hash,
      s.current_jira_revision, s.current_jira_hash, s.proposed_patch, s.proposal_id,
      s.proposed_against_jira_revision, s.proposed_against_jira_hash, s.proposed_rationale,
      s.proposed_evidence, s.proposal_created_at, s.active_question_id, s.last_publish_error,
      s.created_at, s.updated_at FROM collaborative_edit_sessions s
      JOIN jira_work_items w ON w.id = s.jira_work_item_id
      WHERE ${clauses.join(' AND ')} ORDER BY s.updated_at DESC, s.id`, values,
  );
  return result.rows;
}

export async function getOpenJobId(db: Queryable, projectId: string, sessionId: string): Promise<string | null> {
  const result = await db.query<{ id: string }>(
    `SELECT id FROM agent_jobs WHERE project_id = $1 AND (collaborative_edit_session_id = $2 OR execution_session_id = $2)
      AND status IN ('queued', 'running') ORDER BY created_at, id LIMIT 1`, [projectId, sessionId],
  );
  return result.rows[0]?.id ?? null;
}

export async function getConversation(db: Queryable, projectId: string, sessionId: string): Promise<ContractConversationTurn[]> {
  const turns = await listConversationTurns(db as Db, { projectId, sessionId });
  return turns.map(turn => {
    const value = turn.kind === 'question'
      ? { id: turn.id, sessionId: turn.sessionId, kind: 'question' as const, authorType: 'agent' as const,
        prompt: turn.prompt, rationale: turn.rationale,
        ...(turn.expectedAnswer === undefined ? {} : { expectedAnswer: turn.expectedAnswer }), evidence: turn.evidence,
        status: turn.status, createdAt: safeDate(turn.createdAt, 'conversation createdAt') }
      : { id: turn.id, sessionId: turn.sessionId, kind: 'answer' as const, authorType: 'human' as const,
        questionId: turn.questionId, answer: turn.answer, createdAt: safeDate(turn.createdAt, 'conversation createdAt') };
    const parsed = ConversationTurnSchema.safeParse(value);
    if (!parsed.success) throw new ProductResetError('conflict', 'Persisted conversation turn is invalid');
    return parsed.data;
  });
}

export async function getSessionIssue(db: Queryable, projectId: string, workItemId: string) {
  const result = await db.query<JiraIssueReadRow>(
    `SELECT site_url, project_key, external_key, external_id, integration_id FROM jira_work_items
      WHERE project_id = $1 AND id = $2 LIMIT 1`, [projectId, workItemId],
  );
  return result.rows[0] ?? null;
}

export async function createExecution(
  pool: pg.Pool,
  input: { projectId: string; integrationId: string; snapshot: { identity: { issueId: string; issueKey: string; projectKey: string; siteUrl: string }; revision: { revision: string; hash: string } }; createdBy: string; idempotencyKey: string },
): Promise<{ session: Awaited<ReturnType<typeof createExecutionSession>>; job: AgentJob }> {
  return withTransaction(pool, async db => {
    const workItem = await upsertJiraWorkItem(db as Db, {
      projectId: input.projectId, integrationId: input.integrationId, siteUrl: input.snapshot.identity.siteUrl,
      projectKey: input.snapshot.identity.projectKey, externalId: input.snapshot.identity.issueId,
      externalKey: input.snapshot.identity.issueKey, revision: input.snapshot.revision.revision,
      revisionHash: input.snapshot.revision.hash,
    });
    const session = await createExecutionSession(db as Db, {
      projectId: input.projectId, jiraWorkItemId: workItem.id, stage: 'implementation',
      baseJiraRevision: input.snapshot.revision.revision, baseJiraHash: input.snapshot.revision.hash,
      createdBy: input.createdBy, startIdempotencyKey: input.idempotencyKey,
    });
    const outcome = await enqueueAgentJobWithOutcome(db as Db, {
      projectId: input.projectId, executionSessionId: session.id, stage: 'implementation',
      idempotencyKey: `${session.id}:initial-execution-job`,
    });
    return { session, job: parseJob(outcome.job) };
  });
}

export async function claimExecutionJob(
  pool: pg.Pool,
  input: { projectId: string; ownerId: string; leaseSeconds: number },
): Promise<{ job: AgentJob; lease: AgentJobLease } | null> {
  return withTransaction(pool, async db => {
    const claimed = await claimAgentJobs(db as Db, {
      projectId: input.projectId, ownerId: input.ownerId, capabilities: ['execution'], limit: 1,
      leaseSeconds: input.leaseSeconds,
    });
    const first = claimed[0];
    if (!first) return null;
    const transitioned = await transitionExecutionSession(db as Db, {
      projectId: input.projectId, sessionId: first.job.payload.primitive === 'execution' ? first.job.payload.sessionId : '',
      toStatus: 'running', expectedStatus: 'queued',
    });
    if (!transitioned) throw new ProductResetError('conflict', 'Execution session cannot start');
    return { job: parseJob(first.job), lease: first.lease };
  });
}

export async function completeExecutionJob(
  pool: pg.Pool,
  input: { projectId: string; jobId: string; lease: AgentJobLease; result: AgentJob['result'] },
): Promise<AgentJob | null> {
  return withTransaction(pool, async db => {
    if (input.result === null) throw new ProductResetError('conflict', 'Execution result is required');
    const completed = await markAgentJobSucceeded(db as Db, {
      projectId: input.projectId, jobId: input.jobId, lease: input.lease, result: input.result,
    });
    if (!completed) return null;
    const subject = completed.payload.primitive === 'execution' ? completed.payload.sessionId : null;
    if (!subject) throw new ProductResetError('conflict', 'Execution job subject is invalid');
    const target = input.result.kind === 'execution_failed' ? 'failed' : 'verifying';
    const transitioned = await transitionExecutionSession(db as Db, {
      projectId: input.projectId, sessionId: subject, toStatus: target, expectedStatus: 'running',
    });
    if (!transitioned) throw new ProductResetError('conflict', 'Execution session cannot record job completion');
    return parseJob(completed);
  });
}

export async function failExecutionContextJob(
  pool: pg.Pool,
  input: { projectId: string; jobId: string; lease: AgentJobLease; error: string },
): Promise<void> {
  await withTransaction(pool, async db => {
    const failed = await markAgentJobFailed(db as Db, {
      projectId: input.projectId, jobId: input.jobId, lease: input.lease,
      error: input.error, retryable: true,
    });
    if (!failed) return;
    if (failed.payload.primitive === 'execution') {
      await transitionExecutionSession(db as Db, {
        projectId: input.projectId, sessionId: failed.payload.sessionId,
        toStatus: 'queued', expectedStatus: 'running',
      });
    }
  });
}

export async function failJob(
  pool: pg.Pool,
  input: { projectId: string; jobId: string; lease: AgentJobLease; error: string; retryable: boolean },
): Promise<AgentJob | null> {
  return withTransaction(pool, async db => {
    const failed = await markAgentJobFailed(db as Db, input);
    if (!failed) return null;
    if (failed.payload.primitive === 'execution') {
      const transitioned = await transitionExecutionSession(db as Db, {
        projectId: input.projectId, sessionId: failed.payload.sessionId,
        toStatus: input.retryable ? 'queued' : 'failed', expectedStatus: 'running',
      });
      if (!transitioned) throw new ProductResetError('conflict', 'Execution session cannot record job failure');
    }
    return parseJob(failed);
  });
}

export interface ExecutionReadRow {
  id: string; project_id: string; jira_work_item_id: string; stage: 'implementation';
  status: 'queued' | 'running' | 'verifying' | 'completed' | 'failed';
  base_jira_revision: string; base_jira_hash: string; current_jira_revision: string; current_jira_hash: string;
  created_at: Date; updated_at: Date;
}

export type { ExecutionReadRow as ExecutionSessionReadRow };

export async function getExecution(db: Queryable, projectId: string, sessionId: string): Promise<ExecutionReadRow | null> {
  const result = await db.query<ExecutionReadRow>(
    `SELECT id, project_id, jira_work_item_id, stage, status, base_jira_revision, base_jira_hash,
      current_jira_revision, current_jira_hash, created_at, updated_at FROM execution_sessions
      WHERE project_id = $1 AND id = $2 LIMIT 1`, [projectId, sessionId],
  );
  return result.rows[0] ?? null;
}

export async function listExecutions(db: Queryable, projectId: string): Promise<ExecutionReadRow[]> {
  const result = await db.query<ExecutionReadRow>(
    `SELECT id, project_id, jira_work_item_id, stage, status, base_jira_revision, base_jira_hash,
      current_jira_revision, current_jira_hash, created_at, updated_at FROM execution_sessions
      WHERE project_id = $1 ORDER BY updated_at DESC, id`, [projectId],
  );
  return result.rows;
}

export async function assertProject(db: Queryable, projectId: string): Promise<boolean> {
  const result = await db.query<{ id: string }>('SELECT id FROM projects WHERE id = $1 LIMIT 1', [projectId]);
  return result.rows.length > 0;
}

/**
 * Adapts the concrete Postgres primitives to the transport-neutral application
 * port. No HTTP or provider concerns cross this boundary.
 */
export function createPostgresProductResetPersistence(db: pg.Pool): ProductResetPersistence {
  return {
    collaborativeEdits: createPostgresCollaborativeEditUnitOfWork(db),
    assertProject: projectId => assertProject(db, projectId),
    getAuthenticatedRunner: input => getAuthenticatedRunner(db, input),
    getAgentJob: input => getAgentJob(db, input),
    heartbeatAgentJob: input => heartbeatAgentJob(db, input),
    markAgentJobFailed: input => markAgentJobFailed(db, input),
    createPairing: input => createPairing(db, input),
    exchangePairing: input => exchangePairing(db, input),
    listRunners: projectId => listRunners(db, projectId),
    heartbeatRunner: input => heartbeatRunner(db, input),
    upsertRepository: input => upsertRepository(db, input),
    listRepositories: input => listRepositories(db, input),
    getSessionRow: (projectId, sessionId) => getSessionRow(db, projectId, sessionId),
    listSessionRows: (projectId, filter) => listSessionRows(db, projectId, filter),
    getOpenJobId: (projectId, sessionId) => getOpenJobId(db, projectId, sessionId),
    getConversation: (projectId, sessionId) => getConversation(db, projectId, sessionId),
    getSessionIssue: (projectId, workItemId) => getSessionIssue(db, projectId, workItemId),
    createExecution: input => createExecution(db, input),
    claimExecutionJob: input => claimExecutionJob(db, input),
    completeExecutionJob: input => completeExecutionJob(db, input),
    failExecutionContextJob: input => failExecutionContextJob(db, input),
    failJob: input => failJob(db, input),
    getExecution: (projectId, sessionId) => getExecution(db, projectId, sessionId),
    listExecutions: projectId => listExecutions(db, projectId),
  };
}

export { claimAgentJobs, getAgentJob, heartbeatAgentJob, markAgentJobFailed, markAgentJobSucceeded };
