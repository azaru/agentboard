import type pg from 'pg';
import { isDeepStrictEqual } from 'node:util';
import { withTransaction } from '../../../db.js';
import type {
  AgentJob as DomainAgentJob,
  AgentJobResult,
  ClaimedAgentJob,
  CollaborativeEditSession,
  ConversationTurn,
  JiraIssuePatch,
  NewAgentJob,
  AgentJobLease,
  QuestionTurn,
  AnswerTurn,
} from '../../domain/types.js';
import type {
  AgentJobQueue,
  CollaborativeEditSessionRepository,
  CollaborativeEditTransaction,
  CollaborativeEditUnitOfWork,
  ConversationRepository,
  JiraUpdateOutbox,
  JiraUpdateRequest,
  JiraWorkspaceLinkOutbox,
  JiraWorkspaceLinkRequest,
  EnqueueAgentJobResult,
  CompleteAgentJobInput,
  CompleteAgentJobQueueResult,
  ClaimAgentJobInput,
  JiraWorkItemRepository,
} from '../../application/ports.js';
import type { JiraIssueIdentity, JiraIssueSnapshot, JiraRevision } from '../../domain/types.js';
import {
  getApplicationCollaborativeEditSession,
  findApplicationCollaborativeEditSessionByStartIdempotencyKey,
  insertApplicationCollaborativeEditSession,
  saveApplicationCollaborativeEditSession,
  type CollaborativeEditSessionWithWorkItem,
} from './collaborativeEditSessions.js';
import {
  getJiraWorkItem,
  updateJiraWorkItemRevision,
  upsertJiraWorkItem,
  type JiraWorkItem,
} from './jiraWorkItems.js';
import {
  answerConversationQuestion,
  appendConversationQuestion,
  findConversationTurnByIdempotencyKey,
  listConversationTurns,
  type ConversationTurn as RawConversationTurn,
} from './conversationTurns.js';
import {
  claimAgentJobs,
  enqueueAgentJobWithOutcome,
  getAgentJob,
  markAgentJobSucceeded,
  type AgentJob as RawAgentJob,
} from './agentJobs.js';
import {
  enqueueOutboxJobWithOutcome,
  getOutboxJob,
  retryOutboxJob,
  type OutboxJob,
} from './outboxJobs.js';

function asDate(value: Date | string, name: string): Date {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid ${name} date returned by PostgreSQL`);
  return date;
}

function requiredString(value: string | null | undefined, name: string): string {
  if (value === null || value === undefined || value.trim().length === 0) {
    throw new Error(`Invalid persisted ${name}`);
  }
  return value;
}

function publicationFromRaw(raw: NonNullable<CollaborativeEditSessionWithWorkItem['session']['publication']>): {
  jobId: string;
  idempotencyKey: string;
  expectedBaseRevision: { revision: string; hash: string };
  requestedAt: Date;
} {
  return {
    jobId: requiredString(raw.jobId, 'publication job id'),
    idempotencyKey: requiredString(raw.idempotencyKey, 'publication idempotency key'),
    expectedBaseRevision: {
      revision: requiredString(raw.expectedRevision, 'publication expected revision'),
      hash: requiredString(raw.expectedHash, 'publication expected hash'),
    },
    requestedAt: raw.requestedAt === null
      ? (() => { throw new Error('Invalid persisted publication requestedAt'); })()
      : asDate(raw.requestedAt, 'publication requestedAt'),
  };
}

export function sameJson(left: unknown, right: unknown): boolean {
  return isDeepStrictEqual(left, right);
}

function sameJiraWorkItem(
  workItem: JiraWorkItem,
  integrationId: string,
  identity: JiraIssueIdentity,
): boolean {
  return workItem.integrationId === integrationId &&
    workItem.provider === identity.provider &&
    workItem.siteUrl === identity.siteUrl &&
    workItem.projectKey === identity.projectKey &&
    workItem.externalKey === identity.issueKey &&
    workItem.externalId === identity.issueId;
}

function issueFromWorkItem(workItem: JiraWorkItem): JiraIssueIdentity {
  return {
    provider: 'jira',
    siteUrl: workItem.siteUrl,
    projectKey: workItem.projectKey,
    issueKey: workItem.externalKey,
    issueId: workItem.externalId,
  };
}

function publicationFromSavedApproval(raw: NonNullable<CollaborativeEditSessionWithWorkItem['session']['lastPublishedApproval']>): {
  jobId: string;
  idempotencyKey: string;
  expectedBaseRevision: { revision: string; hash: string };
  requestedAt: Date;
} {
  return {
    jobId: requiredString(raw.publication.jobId, 'last published job id'),
    idempotencyKey: requiredString(raw.publication.idempotencyKey, 'last published idempotency key'),
    expectedBaseRevision: {
      revision: requiredString(raw.publication.expectedBaseRevision.revision, 'last published expected revision'),
      hash: requiredString(raw.publication.expectedBaseRevision.hash, 'last published expected hash'),
    },
    requestedAt: raw.publication.requestedAt === null
      ? (() => { throw new Error('Invalid persisted last published requestedAt'); })()
      : asDate(raw.publication.requestedAt, 'last published requestedAt'),
  };
}

function toDomainSession(joined: CollaborativeEditSessionWithWorkItem): CollaborativeEditSession {
  const raw = joined.session;
  const lastPublishedApproval = raw.lastPublishedApproval === null
    ? null
    : {
      proposalId: requiredString(raw.lastPublishedApproval.proposalId, 'last published proposal id'),
      publication: publicationFromSavedApproval(raw.lastPublishedApproval),
    };
  return {
    id: raw.id,
    projectId: raw.projectId,
    createdBy: requiredString(raw.createdBy, 'session createdBy'),
    jiraIntegrationId: requiredString(joined.workItem.integrationId, 'Jira integration id'),
    stage: raw.stage,
    jiraIssue: issueFromWorkItem(joined.workItem),
    status: raw.status,
    baseJiraRevision: {
      revision: requiredString(raw.baseJiraRevision, 'base Jira revision'),
      hash: requiredString(raw.baseJiraHash, 'base Jira hash'),
    },
    pendingPatch: raw.proposedPatch as JiraIssuePatch | null,
    proposalId: raw.proposalId,
    proposedAgainst: raw.proposedAgainstJiraRevision === null || raw.proposedAgainstJiraHash === null
      ? null
      : { revision: raw.proposedAgainstJiraRevision, hash: raw.proposedAgainstJiraHash },
    proposedRationale: raw.proposedRationale,
    proposalCreatedAt: raw.proposalCreatedAt === null ? null : asDate(raw.proposalCreatedAt, 'proposal createdAt'),
    proposedEvidence: [...raw.proposedEvidence],
    activeQuestionId: raw.activeQuestionId,
    publication: raw.publication === null ? null : publicationFromRaw(raw.publication),
    lastPublishedJobId: lastPublishedApproval?.publication.jobId ?? null,
    lastPublishedApproval,
    lastPublishError: raw.lastPublishError,
    startIdempotencyKey: requiredString(raw.startIdempotencyKey, 'start idempotency key'),
    createdAt: asDate(raw.createdAt, 'session createdAt'),
    updatedAt: asDate(raw.updatedAt, 'session updatedAt'),
    version: raw.version,
  };
}

function saveInput(session: CollaborativeEditSession) {
  return {
    projectId: session.projectId,
    sessionId: session.id,
    expectedVersion: session.version - 1,
    status: session.status,
    baseJiraRevision: session.baseJiraRevision.revision,
    baseJiraHash: session.baseJiraRevision.hash,
    proposedPatch: session.pendingPatch as Record<string, unknown> | null,
    proposalId: session.proposalId,
    proposedAgainstJiraRevision: session.proposedAgainst?.revision ?? null,
    proposedAgainstJiraHash: session.proposedAgainst?.hash ?? null,
    proposedRationale: session.proposedRationale,
    proposedEvidence: session.proposedEvidence,
    proposalCreatedAt: session.proposalCreatedAt,
    activeQuestionId: session.activeQuestionId,
    publication: session.publication === null
      ? null
      : {
        jobId: session.publication.jobId,
        idempotencyKey: session.publication.idempotencyKey,
        expectedRevision: session.publication.expectedBaseRevision.revision,
        expectedHash: session.publication.expectedBaseRevision.hash,
        requestedAt: session.publication.requestedAt,
      },
    lastPublishedApproval: session.lastPublishedApproval === null
      ? null
      : {
        proposalId: session.lastPublishedApproval.proposalId,
        publication: {
          jobId: session.lastPublishedApproval.publication.jobId,
          idempotencyKey: session.lastPublishedApproval.publication.idempotencyKey,
          expectedRevision: session.lastPublishedApproval.publication.expectedBaseRevision.revision,
          expectedHash: session.lastPublishedApproval.publication.expectedBaseRevision.hash,
          requestedAt: session.lastPublishedApproval.publication.requestedAt,
        },
      },
    lastPublishError: session.lastPublishError,
  };
}

function toDomainTurn(raw: RawConversationTurn): ConversationTurn {
  if (raw.kind === 'question') {
    const turn: QuestionTurn = {
      kind: 'question',
      id: raw.id,
      sessionId: raw.sessionId,
      authorType: 'agent',
      prompt: raw.prompt,
      rationale: raw.rationale,
      ...(raw.expectedAnswer === undefined ? {} : { expectedAnswer: raw.expectedAnswer }),
      evidence: [...raw.evidence],
      status: raw.status,
      jobId: raw.jobId,
      idempotencyKey: raw.idempotencyKey,
      createdAt: asDate(raw.createdAt, 'question createdAt'),
    };
    return turn;
  }
  const turn: AnswerTurn = {
    kind: 'answer',
    id: raw.id,
    sessionId: raw.sessionId,
    authorType: 'human',
    questionId: raw.questionId,
    answer: raw.answer,
    author: raw.author,
    idempotencyKey: raw.idempotencyKey,
    createdAt: asDate(raw.createdAt, 'answer createdAt'),
  };
  return turn;
}

function toDomainJob(raw: RawAgentJob): DomainAgentJob {
  const result = raw.result === null
    ? null
    : raw.result.kind === 'question' || raw.result.kind === 'proposal'
      ? raw.result as AgentJobResult
      : (() => { throw new Error(`Unsupported result '${raw.result.kind}' in collaborative-edit job`); })();
  return {
    id: raw.id,
    projectId: raw.projectId,
    status: raw.status,
    payload: raw.payload,
    attempts: raw.attempts,
    result,
    createdAt: asDate(raw.createdAt, 'agent job createdAt'),
    updatedAt: asDate(raw.updatedAt, 'agent job updatedAt'),
  };
}

function toDomainLease(lease: AgentJobLease): AgentJobLease {
  requiredString(lease.ownerId, 'agent lease owner');
  requiredString(lease.fencingToken, 'agent fencing token');
  asDate(lease.expiresAt, 'agent lease expiresAt');
  return lease;
}


class PostgresSessionRepository implements CollaborativeEditSessionRepository {
  constructor(private readonly db: pg.PoolClient) {}

  async getById(input: { projectId: string; sessionId: string }): Promise<CollaborativeEditSession | null> {
    const found = await getApplicationCollaborativeEditSession(this.db, { projectId: input.projectId, sessionId: input.sessionId, forUpdate: true });
    return found ? toDomainSession(found) : null;
  }

  async findByStartIdempotencyKey(input: {
    projectId: string;
    issueId: string;
    stage: CollaborativeEditSession['stage'];
    idempotencyKey: string;
  }): Promise<CollaborativeEditSession | null> {
    const workItem = await getJiraWorkItem(this.db, { projectId: input.projectId, externalId: input.issueId });
    if (!workItem) return null;
    const found = await findApplicationCollaborativeEditSessionByStartIdempotencyKey(this.db, {
      projectId: input.projectId,
      jiraWorkItemId: workItem.id,
      stage: input.stage,
      idempotencyKey: input.idempotencyKey,
    });
    return found ? toDomainSession(found) : null;
  }

  async insert(session: CollaborativeEditSession): Promise<'inserted' | 'already_exists'> {
    const workItem = await getJiraWorkItem(this.db, { projectId: session.projectId, externalId: session.jiraIssue.issueId });
    if (!workItem) throw new Error(`Jira work item '${session.jiraIssue.issueId}' was not recorded before session insert`);
    if (!sameJiraWorkItem(workItem, session.jiraIntegrationId, session.jiraIssue)) {
      throw new Error(`Jira work item '${session.jiraIssue.issueId}' does not match the session Jira identity`);
    }
    return insertApplicationCollaborativeEditSession(this.db, {
      id: session.id,
      projectId: session.projectId,
      jiraWorkItemId: workItem.id,
      stage: session.stage,
      baseJiraRevision: session.baseJiraRevision.revision,
      baseJiraHash: session.baseJiraRevision.hash,
      createdBy: session.createdBy,
      startIdempotencyKey: session.startIdempotencyKey,
    });
  }

  async save(session: CollaborativeEditSession): Promise<void> {
    const workItem = await getJiraWorkItem(this.db, { projectId: session.projectId, externalId: session.jiraIssue.issueId });
    if (!workItem) throw new Error(`Jira work item '${session.jiraIssue.issueId}' disappeared while saving session`);
    if (!sameJiraWorkItem(workItem, session.jiraIntegrationId, session.jiraIssue)) {
      throw new Error(`Jira work item '${session.jiraIssue.issueId}' does not match the session Jira identity`);
    }
    const persisted = await getApplicationCollaborativeEditSession(this.db, {
      projectId: session.projectId,
      sessionId: session.id,
      forUpdate: true,
    });
    if (!persisted || persisted.workItem.id !== workItem.id ||
        !sameJiraWorkItem(persisted.workItem, session.jiraIntegrationId, session.jiraIssue)) {
      throw new Error(`Collaborative-edit session '${session.id}' does not own the supplied Jira identity`);
    }
    await saveApplicationCollaborativeEditSession(this.db, saveInput(session));
  }
}

class PostgresWorkItemRepository implements JiraWorkItemRepository {
  constructor(private readonly db: pg.PoolClient) {}

  async recordSnapshot(input: { projectId: string; integrationId: string; snapshot: JiraIssueSnapshot }): Promise<void> {
    const existing = await getJiraWorkItem(this.db, {
      projectId: input.projectId,
      externalId: input.snapshot.identity.issueId,
    });
    if (existing && !sameJiraWorkItem(existing, input.integrationId, input.snapshot.identity)) {
      throw new Error(`Jira work item '${input.snapshot.identity.issueId}' does not match its existing Jira identity`);
    }
    await upsertJiraWorkItem(this.db, {
      projectId: input.projectId,
      integrationId: input.integrationId,
      siteUrl: input.snapshot.identity.siteUrl,
      projectKey: input.snapshot.identity.projectKey,
      externalId: input.snapshot.identity.issueId,
      externalKey: input.snapshot.identity.issueKey,
      revision: input.snapshot.revision.revision,
      revisionHash: input.snapshot.revision.hash,
    });
  }

  async recordPublishedRevision(input: { projectId: string; integrationId: string; identity: JiraIssueIdentity; revision: JiraRevision }): Promise<void> {
    const workItem = await getJiraWorkItem(this.db, { projectId: input.projectId, externalId: input.identity.issueId });
    if (!workItem || !sameJiraWorkItem(workItem, input.integrationId, input.identity)) {
      throw new Error(`Jira work item '${input.identity.issueId}' does not match the published session integration`);
    }
    if (!await updateJiraWorkItemRevision(this.db, {
      projectId: input.projectId,
      id: workItem.id,
      revision: input.revision.revision,
      revisionHash: input.revision.hash,
    })) throw new Error(`Jira work item '${input.identity.issueId}' disappeared while recording publication`);
  }
}

class PostgresConversationRepository implements ConversationRepository {
  constructor(private readonly db: pg.PoolClient) {}

  async listTurns(input: { projectId: string; sessionId: string }): Promise<readonly ConversationTurn[]> {
    return (await listConversationTurns(this.db, input)).map(toDomainTurn);
  }

  async findTurnByIdempotencyKey(input: { projectId: string; sessionId: string; idempotencyKey: string }): Promise<ConversationTurn | null> {
    const found = await findConversationTurnByIdempotencyKey(this.db, input);
    return found ? toDomainTurn(found) : null;
  }

  async appendTurn(input: { projectId: string; turn: ConversationTurn }): Promise<void> {
    const turn = input.turn;
    const projectId = input.projectId;
    if (turn.kind === 'question') {
      const payload = {
        ...(turn.expectedAnswer === undefined ? {} : { expectedAnswer: turn.expectedAnswer }),
        evidence: [...turn.evidence],
      };
      const inserted = await appendConversationQuestion(this.db, {
        id: turn.id,
        projectId,
        sessionId: turn.sessionId,
        jobId: turn.jobId,
        idempotencyKey: turn.idempotencyKey,
        prompt: turn.prompt,
        rationale: turn.rationale,
        payload,
        author: 'agent',
      });
      if (inserted.id !== turn.id) throw new Error(`Conversation question '${turn.id}' was not inserted with its application id`);
      return;
    }
    const inserted = await answerConversationQuestion(this.db, {
      id: turn.id,
      projectId,
      sessionId: turn.sessionId,
      questionId: turn.questionId,
      idempotencyKey: turn.idempotencyKey,
      answer: turn.answer,
      payload: {},
      author: turn.author,
    });
    if (inserted === null || inserted.id !== turn.id) throw new Error(`Conversation answer '${turn.id}' could not close its question`);
  }
}

class PostgresAgentJobQueue implements AgentJobQueue {
  constructor(private readonly db: pg.PoolClient) {}

  async enqueue(input: NewAgentJob): Promise<EnqueueAgentJobResult> {
    if (input.payload.primitive !== 'collaborative_edit') throw new Error('Collaborative-edit UoW cannot enqueue execution jobs');
    const outcome = await enqueueAgentJobWithOutcome(this.db, {
      id: input.id,
      projectId: input.projectId,
      collaborativeEditSessionId: input.payload.sessionId,
      stage: input.payload.stage,
      idempotencyKey: input.idempotencyKey,
    });
    const job = toDomainJob(outcome.job);
    if (job.projectId !== input.projectId || job.payload.primitive !== 'collaborative_edit' ||
        job.payload.sessionId !== input.payload.sessionId || job.payload.stage !== input.payload.stage) {
      throw new Error(`Agent-job idempotency key '${input.idempotencyKey}' belongs to another job/session`);
    }
    return { kind: outcome.kind, job };
  }

  async claimNext(input: ClaimAgentJobInput): Promise<ClaimedAgentJob | null> {
    const leaseSeconds = Math.max(1, Math.ceil(input.leaseDurationMs / 1000));
    const claimed = await claimAgentJobs(this.db, {
      projectId: input.projectId,
      ownerId: input.ownerId,
      capabilities: [input.primitive],
      limit: 1,
      leaseSeconds,
    });
    const first = claimed[0];
    if (!first) return null;
    return { job: toDomainJob(first.job), lease: toDomainLease(first.lease) };
  }

  async complete(input: CompleteAgentJobInput): Promise<CompleteAgentJobQueueResult> {
    const known = await this.db.query<{ project_id: string }>(
      'SELECT project_id FROM agent_jobs WHERE id = $1 AND project_id = $2 LIMIT 1',
      [input.jobId, input.projectId],
    );
    if (known.rows.length === 0) return { kind: 'not_found' };
    const projectId = input.projectId;
    const succeeded = await markAgentJobSucceeded(this.db, {
      projectId,
      jobId: input.jobId,
      lease: input.lease,
      result: input.result,
    });
    if (succeeded) return { kind: 'succeeded', job: toDomainJob(succeeded) };
    const current = await getAgentJob(this.db, { projectId, jobId: input.jobId });
    if (!current) return { kind: 'not_found' };
    const job = toDomainJob(current);
    if (job.status === 'succeeded') return { kind: 'already_succeeded', job };
    return { kind: 'stale_fence', job };
  }
}

function assertOutboxOwnership(
  job: OutboxJob,
  input: { projectId: string; integrationId: string; sessionId: string; kind: string; idempotencyKey: string },
): void {
  if (job.projectId !== input.projectId || job.integrationId !== input.integrationId ||
      job.collaborativeEditSessionId !== input.sessionId || job.executionSessionId !== null ||
      job.kind !== input.kind || job.idempotencyKey !== input.idempotencyKey) {
    throw new Error(`Outbox idempotency key '${input.idempotencyKey}' belongs to another job/session`);
  }
}

class PostgresWorkspaceLinkOutbox implements JiraWorkspaceLinkOutbox {
  constructor(private readonly db: pg.PoolClient) {}

  async enqueue(input: JiraWorkspaceLinkRequest): Promise<{ kind: 'enqueued' | 'already_enqueued'; jobId: string }> {
    const outcome = await enqueueOutboxJobWithOutcome(this.db, {
      projectId: input.projectId,
      integrationId: input.integrationId,
      collaborativeEditSessionId: input.sessionId,
      kind: 'jira_workspace_link',
      payload: { jiraIssue: input.jiraIssue, workspaceUrl: input.workspaceUrl },
      idempotencyKey: input.idempotencyKey,
      availableAt: input.requestedAt,
    });
    assertOutboxOwnership(outcome.job, {
      projectId: input.projectId,
      integrationId: input.integrationId,
      sessionId: input.sessionId,
      kind: 'jira_workspace_link',
      idempotencyKey: input.idempotencyKey,
    });
    if (!sameJson(outcome.job.payload.jiraIssue, input.jiraIssue) ||
        outcome.job.payload.workspaceUrl !== input.workspaceUrl) {
      throw new Error(`Jira workspace-link idempotency key '${input.idempotencyKey}' belongs to another link`);
    }
    return { kind: outcome.kind, jobId: outcome.job.id };
  }
}

class PostgresJiraUpdateOutbox implements JiraUpdateOutbox {
  constructor(private readonly db: pg.PoolClient) {}

  async enqueue(input: JiraUpdateRequest): Promise<{ kind: 'enqueued' | 'already_enqueued'; jobId: string }> {
    const outcome = await enqueueOutboxJobWithOutcome(this.db, {
      projectId: input.projectId,
      integrationId: input.integrationId,
      collaborativeEditSessionId: input.sessionId,
      kind: 'jira_issue_update',
      payload: { jiraIssue: input.jiraIssue, patch: input.patch },
      idempotencyKey: input.idempotencyKey,
      jiraBaseRevision: input.expectedBaseRevision.revision,
      jiraBaseHash: input.expectedBaseRevision.hash,
      availableAt: input.requestedAt,
    });
    assertOutboxOwnership(outcome.job, {
      projectId: input.projectId,
      integrationId: input.integrationId,
      sessionId: input.sessionId,
      kind: 'jira_issue_update',
      idempotencyKey: input.idempotencyKey,
    });
    if (outcome.job.jiraBaseRevision !== input.expectedBaseRevision.revision ||
        outcome.job.jiraBaseHash !== input.expectedBaseRevision.hash ||
        !sameJson(outcome.job.payload.patch, input.patch) ||
        !sameJson(outcome.job.payload.jiraIssue, input.jiraIssue)) {
      throw new Error(`Jira update idempotency key '${input.idempotencyKey}' belongs to another update`);
    }
    return { kind: outcome.kind, jobId: outcome.job.id };
  }

  async retry(input: {
    projectId: string;
    integrationId: string;
    sessionId: string;
    publicationJobId: string;
    idempotencyKey: string;
    jiraIssue: JiraIssueIdentity;
    expectedBaseRevision: JiraRevision;
    patch: JiraIssuePatch;
  }): Promise<{ kind: 'retried' | 'already_pending'; jobId: string }> {
    const existing = await getOutboxJob(this.db, { projectId: input.projectId, jobId: input.publicationJobId });
    if (!existing) throw new Error(`Jira update publication '${input.publicationJobId}' was not found`);
    assertOutboxOwnership(existing, {
      projectId: input.projectId,
      integrationId: input.integrationId,
      sessionId: input.sessionId,
      kind: 'jira_issue_update',
      idempotencyKey: input.idempotencyKey,
    });
    if (existing.jiraBaseRevision !== input.expectedBaseRevision.revision ||
        existing.jiraBaseHash !== input.expectedBaseRevision.hash ||
        !sameJson(existing.payload.patch, input.patch) ||
        !sameJson(existing.payload.jiraIssue, input.jiraIssue)) {
      throw new Error(`Jira update publication '${input.publicationJobId}' does not match the failed session publication`);
    }
    if (existing.status === 'pending') return { kind: 'already_pending', jobId: existing.id };
    const retried = await retryOutboxJob(this.db, {
      projectId: input.projectId,
      jobId: input.publicationJobId,
    });
    if (!retried) throw new Error(`Jira update publication '${input.publicationJobId}' is not retryable`);
    return { kind: 'retried', jobId: retried.id };
  }
}

function transactionFor(db: pg.PoolClient): CollaborativeEditTransaction {
  return {
    sessions: new PostgresSessionRepository(db),
    conversations: new PostgresConversationRepository(db),
    jobs: new PostgresAgentJobQueue(db),
    jiraWorkItems: new PostgresWorkItemRepository(db),
    jiraUpdates: new PostgresJiraUpdateOutbox(db),
    workspaceLinks: new PostgresWorkspaceLinkOutbox(db),
  };
}

export function createPostgresCollaborativeEditUnitOfWork(
  pool: pg.Pool,
): CollaborativeEditUnitOfWork {
  return {
    run<T>(work: (transaction: CollaborativeEditTransaction) => Promise<T>): Promise<T> {
      return withTransaction(pool, client => work(transactionFor(client)));
    },
  };
}
