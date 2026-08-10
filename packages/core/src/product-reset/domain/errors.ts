import type { JiraIssuePatch, JiraRevision, CollaborativeEditStatus } from './types.js';

export interface SessionNotFoundError {
  readonly code: 'session_not_found';
  readonly sessionId: string;
  readonly message: string;
}

export interface JobNotFoundError {
  readonly code: 'job_not_found';
  readonly jobId: string;
  readonly message: string;
}

export interface IllegalTransitionError {
  readonly code: 'illegal_transition';
  readonly sessionId: string;
  readonly from: CollaborativeEditStatus;
  readonly to: CollaborativeEditStatus;
  readonly message: string;
}

export interface SessionNotActiveError {
  readonly code: 'session_not_active';
  readonly sessionId: string;
  readonly status: CollaborativeEditStatus;
  readonly message: string;
}

export interface InvalidSessionInputError {
  readonly code: 'invalid_session_input';
  readonly message: string;
}

export interface InvalidQuestionError {
  readonly code: 'invalid_question';
  readonly message: string;
}

export interface QuestionNotOpenError {
  readonly code: 'question_not_open';
  readonly sessionId: string;
  readonly questionId: string;
  readonly message: string;
}

export interface MultipleUnansweredQuestionsError {
  readonly code: 'multiple_unanswered_questions';
  readonly sessionId: string;
  readonly questionIds: readonly string[];
  readonly message: string;
}

export interface InvalidPatchError {
  readonly code: 'invalid_patch';
  readonly patch: JiraIssuePatch;
  readonly message: string;
}

export interface StaleFenceError {
  readonly code: 'stale_fence';
  readonly jobId: string;
  readonly ownerId: string;
  readonly fencingToken: string;
  readonly message: string;
}

export interface JobSessionMismatchError {
  readonly code: 'job_session_mismatch';
  readonly jobId: string;
  readonly expectedSessionId: string;
  readonly actualSessionId: string;
  readonly message: string;
}

export interface UnsupportedJobPrimitiveError {
  readonly code: 'unsupported_job_primitive';
  readonly jobId: string;
  readonly primitive: string;
  readonly message: string;
}

export interface BaseRevisionConflictError {
  readonly code: 'base_revision_conflict';
  readonly sessionId: string;
  readonly expected: JiraRevision;
  readonly actual: JiraRevision;
  readonly message: string;
}

export interface PublicationMissingError {
  readonly code: 'publication_missing';
  readonly sessionId: string;
  readonly message: string;
}

export interface ProposalMismatchError {
  readonly code: 'proposal_mismatch';
  readonly sessionId: string;
  readonly expectedProposalId: string;
  readonly actualProposalId: string;
  readonly message: string;
}

export interface PublicationJobMismatchError {
  readonly code: 'publication_job_mismatch';
  readonly sessionId: string;
  readonly expectedJobId: string;
  readonly actualJobId: string;
  readonly message: string;
}

export interface InvalidAgentResultError {
  readonly code: 'invalid_agent_result';
  readonly message: string;
}

export interface InvalidPublishFailureError {
  readonly code: 'invalid_publish_failure';
  readonly message: string;
}

export interface IdempotencyConflictError {
  readonly code: 'idempotency_conflict';
  readonly idempotencyKey: string;
  readonly message: string;
}

export interface JiraIssueMismatchError {
  readonly code: 'jira_issue_mismatch';
  readonly sessionId: string;
  readonly message: string;
}

export type CollaborativeEditDomainError =
  | SessionNotFoundError
  | JobNotFoundError
  | IllegalTransitionError
  | SessionNotActiveError
  | InvalidSessionInputError
  | InvalidQuestionError
  | QuestionNotOpenError
  | MultipleUnansweredQuestionsError
  | InvalidPatchError
  | StaleFenceError
  | JobSessionMismatchError
  | UnsupportedJobPrimitiveError
  | BaseRevisionConflictError
  | PublicationMissingError
  | ProposalMismatchError
  | PublicationJobMismatchError
  | InvalidAgentResultError
  | InvalidPublishFailureError
  | IdempotencyConflictError
  | JiraIssueMismatchError;

export function sessionNotFound(sessionId: string): SessionNotFoundError {
  return {
    code: 'session_not_found',
    sessionId,
    message: `Collaborative-edit session '${sessionId}' was not found`,
  };
}

export function jobNotFound(jobId: string): JobNotFoundError {
  return {
    code: 'job_not_found',
    jobId,
    message: `Agent job '${jobId}' was not found`,
  };
}
