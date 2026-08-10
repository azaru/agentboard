import type {
  JiraIssueIdentity,
  JiraIssueLocator,
} from '@agentboard/contracts';
import { failure, success, type DomainResult } from '../domain/result.js';
import {
  assertQuestionInvariant,
  buildAnswerTurn,
  buildQuestionTurn,
  findOpenQuestion,
  transitionSession,
  retryFailedPublication,
  validatePatch,
  validateQuestion,
} from '../domain/transitions.js';
import {
  jobNotFound,
  sessionNotFound,
  type CollaborativeEditDomainError,
} from '../domain/errors.js';
import {
  sameJiraRevision,
  sameJsonValue,
  type AgentJob,
  type AgentJobLease,
  type AgentJobResult,
  type CollaborativeEditSession,
  type CollaborativeEditStage,
  type ConversationTurn,
  type JiraIssuePatch,
  type JiraRevision,
  jobSessionId,
  jobStage,
} from '../domain/types.js';
import type {
  CollaborativeEditPorts,
  EnqueueAgentJobResult,
} from './ports.js';
import { runDomainTransaction } from './transaction.js';

export type UseCaseResult<T> = Promise<DomainResult<T, CollaborativeEditDomainError>>;

export interface StartCollaborativeEditInput {
  readonly projectId: string;
  /** Internal audit actor supplied by the authenticated HTTP request. */
  readonly createdBy: string;
  readonly stage: CollaborativeEditStage;
  readonly jiraIssue: JiraIssueLocator;
  readonly idempotencyKey: string;
}

export interface StartCollaborativeEditValue {
  readonly kind: 'started' | 'already_started';
  readonly session: CollaborativeEditSession;
  readonly job: AgentJob | null;
  readonly jobEnqueue: EnqueueAgentJobResult['kind'] | null;
  /** Stable control-plane URL; it is derived rather than persisted as an artifact. */
  readonly workspaceUrl: string;
  readonly workspaceLinkJobId: string | null;
  readonly workspaceLinkEnqueue: 'enqueued' | 'already_enqueued' | null;
}

export interface ClaimAgentJobInput {
  readonly projectId: string;
  readonly ownerId: string;
  readonly leaseDurationMs: number;
}

export type ClaimAgentJobValue =
  | { readonly kind: 'empty' }
  | {
    readonly kind: 'claimed';
    readonly job: AgentJob;
    readonly lease: AgentJobLease;
    readonly session: CollaborativeEditSession;
  };

export interface CompleteAgentJobInput {
  readonly projectId: string;
  readonly jobId: string;
  readonly lease: AgentJobLease;
  readonly result: AgentJobResult;
}

export type CompleteAgentJobValue =
  | {
    readonly kind: 'question_recorded';
    readonly job: AgentJob;
    readonly session: CollaborativeEditSession;
    readonly turn: ConversationTurn;
  }
  | {
    readonly kind: 'proposal_recorded';
    readonly job: AgentJob;
    readonly session: CollaborativeEditSession;
  }
  | {
    readonly kind: 'already_succeeded';
    readonly job: AgentJob;
    readonly session: CollaborativeEditSession;
  };

export interface AnswerQuestionInput {
  readonly projectId: string;
  readonly sessionId: string;
  readonly questionId: string;
  readonly answer: string;
  readonly author: string;
  readonly idempotencyKey: string;
}

export type AnswerQuestionValue =
  | {
    readonly kind: 'answered';
    readonly session: CollaborativeEditSession;
    readonly answer: ConversationTurn;
    readonly job: AgentJob;
  }
  | {
    readonly kind: 'already_answered';
    readonly session: CollaborativeEditSession;
    readonly answer: ConversationTurn;
    readonly job: null;
  };

export interface ApproveProposalInput {
  readonly projectId: string;
  readonly sessionId: string;
  readonly proposalId: string;
  readonly expectedRevision: JiraRevision;
  readonly idempotencyKey: string;
}

export type ApproveProposalValue =
  | {
    readonly kind: 'publishing';
    readonly session: CollaborativeEditSession;
    readonly publicationJobId: string;
    readonly enqueue: 'enqueued' | 'already_enqueued';
  }
  | { readonly kind: 'already_publishing'; readonly session: CollaborativeEditSession }
  | { readonly kind: 'already_completed'; readonly session: CollaborativeEditSession };

export interface RetryPublishInput {
  readonly projectId: string;
  readonly sessionId: string;
  readonly publicationJobId: string;
}

export type RetryPublishValue =
  | { readonly kind: 'publishing'; readonly session: CollaborativeEditSession }
  | { readonly kind: 'already_publishing'; readonly session: CollaborativeEditSession }
  | { readonly kind: 'already_completed'; readonly session: CollaborativeEditSession };

export interface PublishCompletionInput {
  readonly projectId: string;
  readonly sessionId: string;
  readonly publicationJobId: string;
  /** Revision returned by the Jira outbox update, not a later ambient Jira read. */
  readonly publishedRevision: JiraRevision;
}

export type PublishCompletionValue =
  | { readonly kind: 'completed'; readonly session: CollaborativeEditSession; readonly revision: JiraRevision }
  | { readonly kind: 'already_completed'; readonly session: CollaborativeEditSession };

export interface PublishFailureInput {
  readonly projectId: string;
  readonly sessionId: string;
  readonly publicationJobId: string;
  readonly reason: string;
}

export type PublishFailureValue =
  | { readonly kind: 'failed'; readonly session: CollaborativeEditSession }
  | { readonly kind: 'already_failed'; readonly session: CollaborativeEditSession };

function invalidInput(message: string): DomainResult<never, CollaborativeEditDomainError> {
  return failure({ code: 'invalid_session_input', message });
}

function invalidAgentResult(message: string): DomainResult<never, CollaborativeEditDomainError> {
  return failure({ code: 'invalid_agent_result', message });
}

function issueMatchesLocator(left: JiraIssueIdentity, right: JiraIssueLocator): boolean {
  return left.provider === right.provider &&
    sameJiraSite(left.siteUrl, right.siteUrl) &&
    left.projectKey === right.projectKey &&
    left.issueKey === right.issueKey &&
    (right.issueId === undefined || left.issueId === right.issueId);
}

function sameJiraSite(left: string, right: string): boolean {
  try {
    const leftUrl = new URL(left);
    const rightUrl = new URL(right);
    if (leftUrl.hostname.toLowerCase().endsWith('.atlassian.net') || rightUrl.hostname.toLowerCase().endsWith('.atlassian.net')) {
      return leftUrl.origin === rightUrl.origin;
    }
    return `${leftUrl.origin}${leftUrl.pathname.replace(/\/+$/, '')}` ===
      `${rightUrl.origin}${rightUrl.pathname.replace(/\/+$/, '')}`;
  } catch {
    return left.replace(/\/+$/, '') === right.replace(/\/+$/, '');
  }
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

function sessionStatusError(
  session: CollaborativeEditSession,
  target: CollaborativeEditSession['status'],
): DomainResult<never, CollaborativeEditDomainError> {
  const transition = transitionSession(session, target, session.updatedAt);
  return transition.ok ? invalidAgentResult('Unexpected session transition') : failure(transition.error);
}

function approvalReplayError(
  session: CollaborativeEditSession,
  input: ApproveProposalInput,
): DomainResult<true, CollaborativeEditDomainError> {
  const expectedProposalId = session.status === 'completed'
    ? session.lastPublishedApproval?.proposalId ?? ''
    : session.proposalId ?? '';
  if (expectedProposalId !== input.proposalId) {
    return failure({
      code: 'proposal_mismatch',
      sessionId: session.id,
      expectedProposalId,
      actualProposalId: input.proposalId,
      message: `Proposal '${input.proposalId}' is not the completed approval for session '${session.id}'`,
    });
  }

  const publication = session.status === 'completed'
    ? session.lastPublishedApproval?.publication
    : session.publication;
  if (!publication) {
    return failure({
      code: 'publication_missing',
      sessionId: session.id,
      message: `Session '${session.id}' has no approval publication metadata`,
    });
  }
  if (!sameJiraRevision(publication.expectedBaseRevision, input.expectedRevision)) {
    return failure({
      code: 'base_revision_conflict',
      sessionId: session.id,
      expected: publication.expectedBaseRevision,
      actual: input.expectedRevision,
      message: `Approval revision does not match the publication for session '${session.id}'`,
    });
  }
  if (publication.idempotencyKey !== input.idempotencyKey) {
    return failure({
      code: 'idempotency_conflict',
      idempotencyKey: input.idempotencyKey,
      message: `Approval idempotency key '${input.idempotencyKey}' does not match the existing publication`,
    });
  }
  return success(true);
}

function startKey(input: StartCollaborativeEditInput): string {
  return input.idempotencyKey.trim();
}

function enqueueKeyForContinuation(sessionId: string, questionId: string, answerKey: string): string {
  return `collaborative-edit:${sessionId}:answer:${questionId}:${answerKey}`;
}

function workspaceLinkKey(sessionId: string): string {
  return `collaborative-edit:${sessionId}:jira-workspace-link`;
}

function newSession(input: {
  sessionId: string;
  startKey: string;
  projectId: string;
  createdBy: string;
  jiraIntegrationId: string;
  jiraIssue: JiraIssueIdentity;
  stage: CollaborativeEditStage;
  revision: JiraRevision;
  now: Date;
}): CollaborativeEditSession {
  return {
    id: input.sessionId,
    projectId: input.projectId,
    createdBy: input.createdBy,
    jiraIntegrationId: input.jiraIntegrationId,
    stage: input.stage,
    jiraIssue: input.jiraIssue,
    status: 'queued',
    baseJiraRevision: input.revision,
    pendingPatch: null,
    proposalId: null,
    proposedAgainst: null,
    proposedRationale: null,
    proposalCreatedAt: null,
    proposedEvidence: [],
    activeQuestionId: null,
    publication: null,
    lastPublishedJobId: null,
    lastPublishedApproval: null,
    lastPublishError: null,
    startIdempotencyKey: input.startKey,
    createdAt: input.now,
    updatedAt: input.now,
    version: 0,
  };
}

function newJob(input: {
  id: string;
  projectId: string;
  sessionId: string;
  stage: CollaborativeEditStage;
  idempotencyKey: string;
  now: Date;
}) {
  return {
    id: input.id,
    projectId: input.projectId,
    payload: {
      primitive: 'collaborative_edit' as const,
      sessionId: input.sessionId,
      stage: input.stage,
    },
    idempotencyKey: input.idempotencyKey,
    createdAt: input.now,
  } as const;
}

export async function startCollaborativeEdit(
  ports: CollaborativeEditPorts,
  input: StartCollaborativeEditInput,
): UseCaseResult<StartCollaborativeEditValue> {
  const startIdempotencyKey = startKey(input);
  if (input.projectId.trim().length === 0 || input.createdBy.trim().length === 0 ||
      input.jiraIssue.siteUrl.trim().length === 0 || input.jiraIssue.projectKey.trim().length === 0 ||
      input.jiraIssue.issueKey.trim().length === 0 || input.idempotencyKey.trim().length === 0) {
    return invalidInput('A collaborative edit requires a project, actor, and Jira issue locator');
  }

  const jiraRead = await ports.jira.readIssue({ projectId: input.projectId, locator: input.jiraIssue });
  if (jiraRead.integrationId.trim().length === 0 || !issueMatchesLocator(jiraRead.snapshot.identity, input.jiraIssue)) {
    return failure({
      code: 'jira_issue_mismatch',
      sessionId: '',
      message: 'The Jira reader returned a different issue than the requested session locator',
    });
  }
  const canonicalJiraIssue = jiraRead.snapshot.identity;
  const existing = await ports.unitOfWork.run(transaction =>
    transaction.sessions.findByStartIdempotencyKey({
      projectId: input.projectId,
      issueId: canonicalJiraIssue.issueId,
      stage: input.stage,
      idempotencyKey: startIdempotencyKey,
    }));
  if (existing) {
    return success({
      kind: 'already_started',
      session: existing,
      job: null,
      jobEnqueue: null,
      workspaceUrl: ports.workspaceUrls.create({ projectId: existing.projectId, sessionId: existing.id }),
      workspaceLinkJobId: null,
      workspaceLinkEnqueue: null,
    });
  }

  const now = ports.clock.now();
  const sessionId = ports.ids.next();
  const jobId = ports.ids.next();
  const session = newSession({
    sessionId,
    startKey: startIdempotencyKey,
    projectId: input.projectId,
    createdBy: input.createdBy.trim(),
    jiraIntegrationId: jiraRead.integrationId,
    jiraIssue: canonicalJiraIssue,
    stage: input.stage,
    revision: jiraRead.snapshot.revision,
    now,
  });
  const jobInput = newJob({
    id: jobId,
    projectId: input.projectId,
    sessionId,
    stage: input.stage,
    idempotencyKey: `${sessionId}:initial-agent-job`,
    now,
  });

  return runDomainTransaction<StartCollaborativeEditValue>(ports.unitOfWork, async transaction => {
    await transaction.jiraWorkItems.recordSnapshot({
      projectId: input.projectId,
      integrationId: jiraRead.integrationId,
      snapshot: jiraRead.snapshot,
    });
    const inserted = await transaction.sessions.insert(session);
    if (inserted === 'already_exists') {
      const raced = await transaction.sessions.findByStartIdempotencyKey({
        projectId: input.projectId,
        issueId: canonicalJiraIssue.issueId,
        stage: input.stage,
        idempotencyKey: startIdempotencyKey,
      });
      if (!raced) {
        return failure({
          code: 'idempotency_conflict',
          idempotencyKey: startIdempotencyKey,
          message: 'A collaborative-edit session already exists but could not be read after the idempotent insert',
        });
      }
      return success({
        kind: 'already_started',
        session: raced,
        job: null,
        jobEnqueue: null,
        workspaceUrl: ports.workspaceUrls.create({ projectId: raced.projectId, sessionId: raced.id }),
        workspaceLinkJobId: null,
        workspaceLinkEnqueue: null,
      });
    }

    const workspaceUrl = ports.workspaceUrls.create({ projectId: session.projectId, sessionId: session.id });
    const workspaceLink = await transaction.workspaceLinks.enqueue({
      idempotencyKey: workspaceLinkKey(session.id),
      projectId: session.projectId,
      integrationId: session.jiraIntegrationId,
      sessionId: session.id,
      jiraIssue: session.jiraIssue,
      workspaceUrl,
      requestedAt: now,
    });
    const enqueue = await transaction.jobs.enqueue(jobInput);
    if (jobSessionId(enqueue.job) !== session.id || enqueue.job.projectId !== session.projectId) {
      return failure({
        code: 'idempotency_conflict',
        idempotencyKey: jobInput.idempotencyKey,
        message: `Agent-job idempotency key '${jobInput.idempotencyKey}' belongs to another session`,
      });
    }
    return success({
      kind: 'started',
      session,
      job: enqueue.job,
      jobEnqueue: enqueue.kind,
      workspaceUrl,
      workspaceLinkJobId: workspaceLink.jobId,
      workspaceLinkEnqueue: workspaceLink.kind,
    });
  });
}

export async function claimAgentJob(
  ports: CollaborativeEditPorts,
  input: ClaimAgentJobInput,
): UseCaseResult<ClaimAgentJobValue> {
  if (input.projectId.trim().length === 0 || input.ownerId.trim().length === 0) {
    return invalidInput('A job claim requires a project and runner owner');
  }
  if (!Number.isFinite(input.leaseDurationMs) || input.leaseDurationMs <= 0) {
    return invalidInput('A job lease must have a positive duration');
  }

  return runDomainTransaction<ClaimAgentJobValue>(ports.unitOfWork, async transaction => {
    const now = ports.clock.now();
    const claimed = await transaction.jobs.claimNext({
      projectId: input.projectId,
      ownerId: input.ownerId,
      leaseDurationMs: input.leaseDurationMs,
      now,
      primitive: 'collaborative_edit',
    });
    if (!claimed) return success({ kind: 'empty' });
    const job = claimed.job;
    const lease = claimed.lease;
    if (job.payload.primitive !== 'collaborative_edit') {
      return failure({
        code: 'unsupported_job_primitive',
        jobId: job.id,
        primitive: job.payload.primitive,
        message: `Collaborative-edit policy cannot claim '${job.payload.primitive}' work`,
      });
    }
    const sessionId = jobSessionId(job);
    const stage = jobStage(job);

    const session = await transaction.sessions.getById({ projectId: input.projectId, sessionId });
    if (!session) return failure(sessionNotFound(sessionId));
    if (stage === null) {
      return failure({
        code: 'unsupported_job_primitive',
        jobId: job.id,
        primitive: job.payload.primitive,
        message: `Collaborative-edit policy cannot process '${job.payload.primitive}' work`,
      });
    }
    if (job.projectId !== session.projectId || stage !== session.stage) {
      return failure({
        code: 'job_session_mismatch',
        jobId: job.id,
        expectedSessionId: session.id,
        actualSessionId: sessionId,
        message: `Agent job '${job.id}' does not belong to its claimed session`,
      });
    }

    if (session.status === 'queued') {
      const moved = transitionSession(session, 'agent_working', now);
      if (!moved.ok) return failure(moved.error);
      await transaction.sessions.save(moved.value);
      return success({ kind: 'claimed', job, lease, session: moved.value });
    }
    if (session.status === 'agent_working') {
      return success({ kind: 'claimed', job, lease, session });
    }
    return sessionStatusError(session, 'agent_working');
  });
}

export async function completeAgentJob(
  ports: CollaborativeEditPorts,
  input: CompleteAgentJobInput,
): UseCaseResult<CompleteAgentJobValue> {
  if (input.projectId.trim().length === 0 || input.jobId.trim().length === 0 ||
      input.lease.ownerId.trim().length === 0 ||
      input.lease.fencingToken.trim().length === 0) {
    return invalidInput('Completing an agent job requires a job id and a fenced lease');
  }

  const resultValidation = input.result.kind === 'question'
    ? validateQuestion(input.result.question)
    : input.result.kind === 'proposal'
      ? validatePatch(input.result.patch)
      : invalidAgentResult('Agent jobs accept only question or proposal results');
  if (!resultValidation.ok) return failure(resultValidation.error);

  return runDomainTransaction<CompleteAgentJobValue>(ports.unitOfWork, async transaction => {
    const completed = await transaction.jobs.complete({
      projectId: input.projectId,
      jobId: input.jobId,
      lease: input.lease,
      result: input.result,
      completedAt: ports.clock.now(),
    });
    if (completed.kind === 'not_found') return failure(jobNotFound(input.jobId));
    if (completed.kind === 'stale_fence') {
      return failure({
        code: 'stale_fence',
        jobId: input.jobId,
        ownerId: input.lease.ownerId,
        fencingToken: input.lease.fencingToken,
        message: `Agent job '${input.jobId}' completion was rejected by its fencing token`,
      });
    }

    const sessionId = jobSessionId(completed.job);
    if (completed.job.payload.primitive !== 'collaborative_edit') {
      return failure({
        code: 'unsupported_job_primitive',
        jobId: completed.job.id,
        primitive: completed.job.payload.primitive,
        message: `Collaborative-edit policy cannot complete '${completed.job.payload.primitive}' work`,
      });
    }
    const stage = jobStage(completed.job);
    const session = await transaction.sessions.getById({ projectId: input.projectId, sessionId });
    if (!session) return failure(sessionNotFound(sessionId));
    if (stage === null) {
      return failure({
        code: 'unsupported_job_primitive',
        jobId: completed.job.id,
        primitive: completed.job.payload.primitive,
        message: `Collaborative-edit policy cannot process '${completed.job.payload.primitive}' work`,
      });
    }
    if (completed.job.projectId !== session.projectId || stage !== session.stage) {
      return failure({
        code: 'job_session_mismatch',
        jobId: completed.job.id,
        expectedSessionId: session.id,
        actualSessionId: sessionId,
        message: `Agent job '${completed.job.id}' is not valid for session '${session.id}'`,
      });
    }
    if (completed.kind === 'already_succeeded') {
      if (completed.job.result === null || !sameJsonValue(completed.job.result, input.result)) {
        return failure({
          code: 'idempotency_conflict',
          idempotencyKey: completed.job.id,
          message: `Agent job '${completed.job.id}' already succeeded with a different result`,
        });
      }
      return success({ kind: 'already_succeeded', job: completed.job, session });
    }

    const turns = await transaction.conversations.listTurns({ projectId: input.projectId, sessionId: session.id });
    const invariant = assertQuestionInvariant(session.id, turns);
    if (!invariant.ok) return failure(invariant.error);

    if (input.result.kind === 'question') {
      if (session.pendingPatch !== null) {
        return invalidAgentResult('An agent cannot ask a question while a Jira proposal is pending');
      }
      if (invariant.value.length > 0) {
        return invalidAgentResult('Only one unanswered agent question is allowed');
      }
      const moved = transitionSession(session, 'needs_human', ports.clock.now());
      if (!moved.ok) return failure(moved.error);
      const turn = buildQuestionTurn({
        id: ports.ids.next(),
        sessionId: session.id,
        jobId: completed.job.id,
        idempotencyKey: `question:${completed.job.id}`,
        question: input.result.question,
        createdAt: ports.clock.now(),
      });
      if (!turn.ok) return failure(turn.error);
      const next = { ...moved.value, activeQuestionId: turn.value.id };
      await transaction.conversations.appendTurn({ projectId: input.projectId, turn: turn.value });
      await transaction.sessions.save(next);
      return success({ kind: 'question_recorded', job: completed.job, session: next, turn: turn.value });
    }

    if (invariant.value.length > 0) {
      return invalidAgentResult('An agent cannot submit a proposal while a question is unanswered');
    }
    if (session.pendingPatch !== null) {
      return invalidAgentResult('A Jira proposal is already pending for this session');
    }
    if (!sameJiraRevision(session.baseJiraRevision, input.result.baseRevision)) {
      return failure({
        code: 'base_revision_conflict',
        sessionId: session.id,
        expected: session.baseJiraRevision,
        actual: input.result.baseRevision,
        message: 'The Jira proposal is based on a different Jira revision',
      });
    }
    const moved = transitionSession(session, 'draft_ready', ports.clock.now());
    if (!moved.ok) return failure(moved.error);
    const next = {
      ...moved.value,
      pendingPatch: input.result.patch,
      proposalId: ports.ids.next(),
      proposedAgainst: input.result.baseRevision,
      proposedRationale: input.result.rationale ?? null,
      proposalCreatedAt: ports.clock.now(),
      proposedEvidence: [...input.result.evidence],
      activeQuestionId: null,
      lastPublishError: null,
    };
    await transaction.sessions.save(next);
    return success({ kind: 'proposal_recorded', job: completed.job, session: next });
  });
}

export async function answerQuestion(
  ports: CollaborativeEditPorts,
  input: AnswerQuestionInput,
): UseCaseResult<AnswerQuestionValue> {
  if (input.projectId.trim().length === 0 || input.sessionId.trim().length === 0 || input.questionId.trim().length === 0 || input.idempotencyKey.trim().length === 0) {
    return invalidInput('Answering a question requires session, question, and idempotency identifiers');
  }

  return runDomainTransaction<AnswerQuestionValue>(ports.unitOfWork, async transaction => {
    const session = await transaction.sessions.getById({ projectId: input.projectId, sessionId: input.sessionId });
    if (!session) return failure(sessionNotFound(input.sessionId));

    const existing = await transaction.conversations.findTurnByIdempotencyKey({
      projectId: input.projectId,
      sessionId: input.sessionId,
      idempotencyKey: input.idempotencyKey,
    });
    if (existing) {
      if (existing.kind !== 'answer' || existing.questionId !== input.questionId ||
          existing.answer !== input.answer.trim() || existing.author !== input.author.trim()) {
        return failure({
          code: 'idempotency_conflict',
          idempotencyKey: input.idempotencyKey,
          message: `Idempotency key '${input.idempotencyKey}' was already used for another conversation turn`,
        });
      }
      return success({ kind: 'already_answered', session, answer: existing, job: null });
    }

    const openQuestion = findOpenQuestion(
      input.sessionId,
      input.questionId,
      await transaction.conversations.listTurns({ projectId: input.projectId, sessionId: input.sessionId }),
    );
    if (!openQuestion.ok) return failure(openQuestion.error);
    if (session.status !== 'needs_human') return sessionStatusError(session, 'agent_working');

    const answer = buildAnswerTurn({
      id: ports.ids.next(),
      sessionId: input.sessionId,
      questionId: input.questionId,
      idempotencyKey: input.idempotencyKey,
      answer: input.answer,
      author: input.author,
      createdAt: ports.clock.now(),
    });
    if (!answer.ok) return failure(answer.error);

    const moved = transitionSession(session, 'agent_working', ports.clock.now());
    if (!moved.ok) return failure(moved.error);
    const next = { ...moved.value, activeQuestionId: null, lastPublishError: null };
    const jobInput = newJob({
      id: ports.ids.next(),
      projectId: session.projectId,
      sessionId: session.id,
      stage: session.stage,
      idempotencyKey: enqueueKeyForContinuation(session.id, input.questionId, input.idempotencyKey),
      now: ports.clock.now(),
    });
    await transaction.conversations.appendTurn({ projectId: input.projectId, turn: answer.value });
    await transaction.sessions.save(next);
    const job = await transaction.jobs.enqueue(jobInput);
    if (job.job.payload.primitive !== 'collaborative_edit' ||
        jobSessionId(job.job) !== session.id || job.job.projectId !== session.projectId) {
      return failure({
        code: 'idempotency_conflict',
        idempotencyKey: jobInput.idempotencyKey,
        message: `Continuation-job idempotency key '${jobInput.idempotencyKey}' belongs to another session`,
      });
    }
    return success({ kind: 'answered', session: next, answer: answer.value, job: job.job });
  });
}

export async function approveProposal(
  ports: CollaborativeEditPorts,
  input: ApproveProposalInput,
): UseCaseResult<ApproveProposalValue> {
  if (input.projectId.trim().length === 0 || input.sessionId.trim().length === 0 || input.proposalId.trim().length === 0 || input.idempotencyKey.trim().length === 0) {
    return invalidInput('Approving a proposal requires session, proposal, revision, and idempotency identifiers');
  }

  const existing = await ports.unitOfWork.run(transaction => transaction.sessions.getById({ projectId: input.projectId, sessionId: input.sessionId }));
  if (!existing) return failure(sessionNotFound(input.sessionId));
  if (existing.status === 'publishing' || existing.status === 'completed') {
    const replay = approvalReplayError(existing, input);
    if (!replay.ok) return failure(replay.error);
    return success({
      kind: existing.status === 'publishing' ? 'already_publishing' : 'already_completed',
      session: existing,
    });
  }
  if (existing.status !== 'draft_ready') return sessionStatusError(existing, 'publishing');
  if (existing.pendingPatch === null || existing.proposalId === null || existing.proposedAgainst === null) {
    return invalidAgentResult('A draft-ready session must have a proposal, patch, and proposed revision');
  }
  if (existing.proposalId !== input.proposalId) {
    return failure({
      code: 'proposal_mismatch',
      sessionId: existing.id,
      expectedProposalId: existing.proposalId,
      actualProposalId: input.proposalId,
      message: `Proposal '${input.proposalId}' is not the active proposal for session '${existing.id}'`,
    });
  }
  if (!sameJiraRevision(existing.proposedAgainst, input.expectedRevision)) {
    return failure({
      code: 'base_revision_conflict',
      sessionId: existing.id,
      expected: existing.proposedAgainst,
      actual: input.expectedRevision,
      message: `Approval revision does not match proposal '${existing.proposalId}'`,
    });
  }

  const current = await ports.jira.readIssue({ projectId: existing.projectId, locator: locatorFromIdentity(existing.jiraIssue) });
  if (!issueMatchesLocator(current.snapshot.identity, locatorFromIdentity(existing.jiraIssue))) {
    return failure({
      code: 'jira_issue_mismatch',
      sessionId: existing.id,
      message: `Jira returned a different issue while approving session '${existing.id}'`,
    });
  }
  if (current.integrationId !== existing.jiraIntegrationId) {
    return failure({
      code: 'jira_issue_mismatch',
      sessionId: existing.id,
      message: `Jira integration changed while approving session '${existing.id}'`,
    });
  }
  if (!sameJiraRevision(input.expectedRevision, current.snapshot.revision)) {
    return failure({
      code: 'base_revision_conflict',
      sessionId: existing.id,
      expected: input.expectedRevision,
      actual: current.snapshot.revision,
      message: `Jira issue '${existing.jiraIssue.issueKey}' changed after the proposal was created`,
    });
  }

  return runDomainTransaction<ApproveProposalValue>(ports.unitOfWork, async transaction => {
    const session = await transaction.sessions.getById({ projectId: input.projectId, sessionId: input.sessionId });
    if (!session) return failure(sessionNotFound(input.sessionId));
    if (session.status === 'publishing' || session.status === 'completed') {
      const replay = approvalReplayError(session, input);
      if (!replay.ok) return failure(replay.error);
      return success({
        kind: session.status === 'publishing' ? 'already_publishing' : 'already_completed',
        session,
      });
    }
    if (session.status !== 'draft_ready') return sessionStatusError(session, 'publishing');
    if (session.pendingPatch === null || session.proposalId === null || session.proposedAgainst === null) {
      return invalidAgentResult('A draft-ready session must have a proposal, patch, and proposed revision');
    }
    if (session.proposalId !== input.proposalId) {
      return failure({
        code: 'proposal_mismatch',
        sessionId: session.id,
        expectedProposalId: session.proposalId,
        actualProposalId: input.proposalId,
        message: `Proposal '${input.proposalId}' is not the active proposal for session '${session.id}'`,
      });
    }
    if (!sameJiraRevision(session.proposedAgainst, input.expectedRevision) ||
        !sameJiraRevision(session.baseJiraRevision, input.expectedRevision)) {
      return failure({
        code: 'base_revision_conflict',
        sessionId: session.id,
        expected: session.proposedAgainst,
        actual: input.expectedRevision,
        message: `Approval revision no longer matches the proposal base`,
      });
    }

    const requestedAt = ports.clock.now();
    const enqueue = await transaction.jiraUpdates.enqueue({
      idempotencyKey: input.idempotencyKey,
      sessionId: session.id,
      projectId: session.projectId,
      integrationId: session.jiraIntegrationId,
      jiraIssue: session.jiraIssue,
      expectedBaseRevision: input.expectedRevision,
      patch: session.pendingPatch,
      requestedAt,
    });
    const moved = transitionSession(session, 'publishing', requestedAt);
    if (!moved.ok) return failure(moved.error);
    const next = {
      ...moved.value,
      publication: {
        jobId: enqueue.jobId,
        idempotencyKey: input.idempotencyKey,
        expectedBaseRevision: input.expectedRevision,
        requestedAt,
      },
      lastPublishError: null,
    };
    await transaction.sessions.save(next);
    return success({ kind: 'publishing', session: next, publicationJobId: enqueue.jobId, enqueue: enqueue.kind });
  });
}

/**
 * Reopens only a failed publication attempt. The existing outbox ownership is
 * deliberately retained; retrying never creates a second Jira update job.
 */
export async function retryPublish(
  ports: CollaborativeEditPorts,
  input: RetryPublishInput,
): UseCaseResult<RetryPublishValue> {
  if (input.projectId.trim().length === 0 || input.sessionId.trim().length === 0 || input.publicationJobId.trim().length === 0) {
    return invalidInput('Retrying a publication requires session and publication identifiers');
  }

  return runDomainTransaction<RetryPublishValue>(ports.unitOfWork, async transaction => {
    const session = await transaction.sessions.getById({ projectId: input.projectId, sessionId: input.sessionId });
    if (!session) return failure(sessionNotFound(input.sessionId));
    if (session.status === 'publishing') {
      if (session.publication?.jobId !== input.publicationJobId) {
        return failure({
          code: 'publication_job_mismatch',
          sessionId: session.id,
          expectedJobId: session.publication?.jobId ?? '',
          actualJobId: input.publicationJobId,
          message: `Publication job '${input.publicationJobId}' does not own session '${session.id}'`,
        });
      }
      return success({ kind: 'already_publishing', session });
    }
    if (session.status === 'completed') {
      if (session.lastPublishedJobId !== input.publicationJobId) {
        return failure({
          code: 'publication_job_mismatch',
          sessionId: session.id,
          expectedJobId: session.lastPublishedJobId ?? '',
          actualJobId: input.publicationJobId,
          message: `Publication job '${input.publicationJobId}' does not own session '${session.id}'`,
        });
      }
      return success({ kind: 'already_completed', session });
    }
    if (session.status !== 'failed') return sessionStatusError(session, 'publishing');
    if (!session.publication) {
      return failure({
        code: 'publication_missing',
        sessionId: session.id,
        message: 'A failed session cannot retry without its original outbox publication',
      });
    }
    if (session.publication.jobId !== input.publicationJobId) {
      return failure({
        code: 'publication_job_mismatch',
        sessionId: session.id,
        expectedJobId: session.publication.jobId,
        actualJobId: input.publicationJobId,
        message: `Publication job '${input.publicationJobId}' does not own session '${session.id}'`,
      });
    }
    if (session.pendingPatch === null) {
      return invalidAgentResult('A failed publication cannot be retried without its Jira patch');
    }
    const moved = retryFailedPublication(session, ports.clock.now());
    if (!moved.ok) return failure(moved.error);
    const retried = await transaction.jiraUpdates.retry({
      projectId: session.projectId,
      integrationId: session.jiraIntegrationId,
      sessionId: session.id,
      publicationJobId: session.publication.jobId,
      idempotencyKey: session.publication.idempotencyKey,
      jiraIssue: session.jiraIssue,
      expectedBaseRevision: session.publication.expectedBaseRevision,
      patch: session.pendingPatch,
    });
    if (retried.jobId !== session.publication.jobId) {
      return failure({
        code: 'publication_job_mismatch',
        sessionId: session.id,
        expectedJobId: session.publication.jobId,
        actualJobId: retried.jobId,
        message: `Publication retry returned a different job for session '${session.id}'`,
      });
    }
    const next = { ...moved.value, lastPublishError: null };
    await transaction.sessions.save(next);
    return success({ kind: 'publishing', session: next });
  });
}

export async function markPublishCompleted(
  ports: CollaborativeEditPorts,
  input: PublishCompletionInput,
): UseCaseResult<PublishCompletionValue> {
  if (input.projectId.trim().length === 0 || input.sessionId.trim().length === 0 || input.publicationJobId.trim().length === 0) {
    return invalidInput('Publishing completion requires project, session, and publication identifiers');
  }
  const existing = await ports.unitOfWork.run(transaction => transaction.sessions.getById({ projectId: input.projectId, sessionId: input.sessionId }));
  if (!existing) return failure(sessionNotFound(input.sessionId));
  if (existing.status === 'completed') {
    if (existing.lastPublishedJobId === input.publicationJobId) {
      if (!sameJiraRevision(existing.baseJiraRevision, input.publishedRevision)) {
        return failure({
          code: 'base_revision_conflict',
          sessionId: existing.id,
          expected: existing.baseJiraRevision,
          actual: input.publishedRevision,
          message: `Publication replay returned a different Jira revision for session '${existing.id}'`,
        });
      }
      return success({ kind: 'already_completed', session: existing });
    }
    return failure({
      code: 'publication_job_mismatch',
      sessionId: input.sessionId,
      expectedJobId: existing.lastPublishedJobId ?? '',
      actualJobId: input.publicationJobId,
      message: `Publication completion does not match the completed publication for session '${input.sessionId}'`,
    });
  }
  if (existing.status !== 'publishing') return sessionStatusError(existing, 'completed');
  if (!existing.publication) return failure({ code: 'publication_missing', sessionId: existing.id, message: 'Publishing session has no outbox publication' });
  if (existing.publication.jobId !== input.publicationJobId) {
    return failure({
      code: 'publication_job_mismatch',
      sessionId: existing.id,
      expectedJobId: existing.publication.jobId,
      actualJobId: input.publicationJobId,
      message: `Publication job '${input.publicationJobId}' does not own session '${existing.id}'`,
    });
  }

  return runDomainTransaction<PublishCompletionValue>(ports.unitOfWork, async transaction => {
    const session = await transaction.sessions.getById({ projectId: input.projectId, sessionId: input.sessionId });
    if (!session) return failure(sessionNotFound(input.sessionId));
    if (session.status === 'completed' && session.lastPublishedJobId === input.publicationJobId) {
      if (!sameJiraRevision(session.baseJiraRevision, input.publishedRevision)) {
        return failure({
          code: 'base_revision_conflict',
          sessionId: session.id,
          expected: session.baseJiraRevision,
          actual: input.publishedRevision,
          message: `Publication replay returned a different Jira revision for session '${session.id}'`,
        });
      }
      return success({ kind: 'already_completed', session });
    }
    if (session.status !== 'publishing') return sessionStatusError(session, 'completed');
    if (!session.publication) return failure({ code: 'publication_missing', sessionId: session.id, message: 'Publishing session has no outbox publication' });
    if (session.publication.jobId !== input.publicationJobId) {
      return failure({
        code: 'publication_job_mismatch',
        sessionId: session.id,
        expectedJobId: session.publication.jobId,
        actualJobId: input.publicationJobId,
        message: `Publication job '${input.publicationJobId}' does not own session '${session.id}'`,
      });
    }
    const moved = transitionSession(session, 'completed', ports.clock.now());
    if (!moved.ok) return failure(moved.error);
    const publishedApproval = session.publication && session.proposalId
      ? { proposalId: session.proposalId, publication: session.publication }
      : null;
    const next = {
      ...moved.value,
      baseJiraRevision: input.publishedRevision,
      pendingPatch: null,
      proposalId: null,
      proposedAgainst: null,
      proposedRationale: null,
      proposalCreatedAt: null,
      proposedEvidence: [],
      publication: null,
      activeQuestionId: null,
      lastPublishedJobId: input.publicationJobId,
      lastPublishedApproval: publishedApproval,
      lastPublishError: null,
    };
    await transaction.jiraWorkItems.recordPublishedRevision({
      projectId: session.projectId,
      integrationId: session.jiraIntegrationId,
      identity: session.jiraIssue,
      revision: input.publishedRevision,
    });
    await transaction.sessions.save(next);
    return success({ kind: 'completed', session: next, revision: input.publishedRevision });
  });
}

export async function markPublishFailed(
  ports: CollaborativeEditPorts,
  input: PublishFailureInput,
): UseCaseResult<PublishFailureValue> {
  const reason = input.reason.trim();
  if (reason.length === 0) return failure({ code: 'invalid_publish_failure', message: 'A publish failure must include a reason' });

  if (input.projectId.trim().length === 0 || input.sessionId.trim().length === 0 || input.publicationJobId.trim().length === 0) {
    return invalidInput('Publishing failure requires project, session, and publication identifiers');
  }
  const existing = await ports.unitOfWork.run(transaction => transaction.sessions.getById({ projectId: input.projectId, sessionId: input.sessionId }));
  if (!existing) return failure(sessionNotFound(input.sessionId));
  if (existing.status === 'failed' && existing.publication?.jobId === input.publicationJobId) {
    return success({ kind: 'already_failed', session: existing });
  }
  if (existing.status !== 'publishing') return sessionStatusError(existing, 'failed');
  if (!existing.publication) return failure({ code: 'publication_missing', sessionId: existing.id, message: 'Publishing session has no outbox publication' });
  if (existing.publication.jobId !== input.publicationJobId) {
    return failure({
      code: 'publication_job_mismatch',
      sessionId: existing.id,
      expectedJobId: existing.publication.jobId,
      actualJobId: input.publicationJobId,
      message: `Publication job '${input.publicationJobId}' does not own session '${existing.id}'`,
    });
  }

  return runDomainTransaction<PublishFailureValue>(ports.unitOfWork, async transaction => {
    const session = await transaction.sessions.getById({ projectId: input.projectId, sessionId: input.sessionId });
    if (!session) return failure(sessionNotFound(input.sessionId));
    if (session.status === 'failed' && session.publication?.jobId === input.publicationJobId) {
      return success({ kind: 'already_failed', session });
    }
    if (session.status !== 'publishing') return sessionStatusError(session, 'failed');
    if (!session.publication) return failure({ code: 'publication_missing', sessionId: session.id, message: 'Publishing session has no outbox publication' });
    if (session.publication.jobId !== input.publicationJobId) {
      return failure({
        code: 'publication_job_mismatch',
        sessionId: session.id,
        expectedJobId: session.publication.jobId,
        actualJobId: input.publicationJobId,
        message: `Publication job '${input.publicationJobId}' does not own session '${session.id}'`,
      });
    }
    const moved = transitionSession(session, 'failed', ports.clock.now());
    if (!moved.ok) return failure(moved.error);
    // Keep both the patch and publication id. A failed external effect is retryable and
    // must never look like a successfully updated Jira issue.
    const next = { ...moved.value, lastPublishError: reason };
    await transaction.sessions.save(next);
    return success({ kind: 'failed', session: next });
  });
}
