import { failure, success, type DomainResult } from './result.js';
import type {
  AnswerTurn,
  CollaborativeEditSession,
  CollaborativeEditStatus,
  ConversationTurn,
  JiraIssuePatch,
  QuestionTurn,
} from './types.js';
import type { ConversationQuestion, EvidenceReference } from '@agentboard/contracts';
import type {
  CollaborativeEditDomainError,
  IllegalTransitionError,
  InvalidPatchError,
  InvalidQuestionError,
  MultipleUnansweredQuestionsError,
  QuestionNotOpenError,
} from './errors.js';

const LEGAL_TRANSITIONS: Readonly<Record<CollaborativeEditStatus, readonly CollaborativeEditStatus[]>> = {
  queued: ['agent_working', 'failed'],
  agent_working: ['needs_human', 'draft_ready', 'failed'],
  needs_human: ['agent_working', 'failed'],
  draft_ready: ['publishing', 'failed'],
  publishing: ['completed', 'failed'],
  completed: [],
  failed: [],
};

export function canTransition(
  from: CollaborativeEditStatus,
  to: CollaborativeEditStatus,
): boolean {
  return LEGAL_TRANSITIONS[from].includes(to);
}

export function transitionSession(
  session: CollaborativeEditSession,
  to: CollaborativeEditStatus,
  now: Date,
): DomainResult<CollaborativeEditSession, IllegalTransitionError> {
  if (!canTransition(session.status, to)) {
    return failure({
      code: 'illegal_transition',
      sessionId: session.id,
      from: session.status,
      to,
      message: `Session '${session.id}' cannot transition from '${session.status}' to '${to}'`,
    });
  }

  return success({
    ...session,
    status: to,
    updatedAt: now,
    version: session.version + 1,
  });
}

/**
 * Failed publication is terminal for ordinary lifecycle transitions. Retrying a
 * dead-lettered Jira effect is an explicit policy operation that keeps the same
 * publication ownership; callers must validate its patch and outbox attempt first.
 */
export function retryFailedPublication(
  session: CollaborativeEditSession,
  now: Date,
): DomainResult<CollaborativeEditSession, IllegalTransitionError> {
  if (session.status !== 'failed') {
    return failure({
      code: 'illegal_transition',
      sessionId: session.id,
      from: session.status,
      to: 'publishing',
      message: `Session '${session.id}' cannot retry publication from '${session.status}'`,
    });
  }
  return success({
    ...session,
    status: 'publishing',
    updatedAt: now,
    version: session.version + 1,
  });
}

export function unansweredQuestions(
  turns: readonly ConversationTurn[],
): readonly QuestionTurn[] {
  const answered = new Set(
    turns
      .filter((turn): turn is AnswerTurn => turn.kind === 'answer')
      .map(turn => turn.questionId),
  );
  return turns.filter(
    (turn): turn is QuestionTurn => turn.kind === 'question' && !answered.has(turn.id),
  );
}

export function assertQuestionInvariant(
  sessionId: string,
  turns: readonly ConversationTurn[],
): DomainResult<readonly QuestionTurn[], MultipleUnansweredQuestionsError> {
  const open = unansweredQuestions(turns);
  return open.length <= 1
    ? success(open)
    : failure({
      code: 'multiple_unanswered_questions',
      sessionId,
      questionIds: open.map(question => question.id),
      message: `Session '${sessionId}' has more than one unanswered question`,
    });
}

export function validateQuestion(
  question: ConversationQuestion,
): DomainResult<ConversationQuestion, InvalidQuestionError> {
  if (question === null || typeof question !== 'object') {
    return failure({ code: 'invalid_question', message: 'An agent question must be an object' });
  }
  if (typeof question.prompt !== 'string' || question.prompt.trim().length === 0) {
    return failure({ code: 'invalid_question', message: 'An agent question cannot be empty' });
  }
  if (typeof question.rationale !== 'string' || question.rationale.trim().length === 0) {
    return failure({ code: 'invalid_question', message: 'An agent question requires a rationale' });
  }
  if (question.expectedAnswer !== undefined && question.expectedAnswer.trim().length === 0) {
    return failure({ code: 'invalid_question', message: 'An expected answer cannot be empty' });
  }
  if (!Array.isArray(question.evidence)) {
    return failure({ code: 'invalid_question', message: 'An agent question requires an evidence array' });
  }
  return success({
    ...question,
    prompt: question.prompt.trim(),
    rationale: question.rationale.trim(),
    expectedAnswer: question.expectedAnswer?.trim(),
    evidence: [...question.evidence] as EvidenceReference[],
  });
}

export function validatePatch(
  patch: JiraIssuePatch,
): DomainResult<JiraIssuePatch, InvalidPatchError> {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    return failure({
      code: 'invalid_patch',
      patch: patch as JiraIssuePatch,
      message: 'A Jira patch must be an object',
    });
  }
  const keys = Object.keys(patch as object);
  const allowed = new Set(['summary', 'description', 'labels', 'customFields']);
  const unknown = keys.find(key => !allowed.has(key));
  if (unknown) {
    return failure({ code: 'invalid_patch', patch, message: `Jira patch field '${unknown}' is not allowed` });
  }

  if (keys.length === 0) {
    return failure({ code: 'invalid_patch', patch, message: 'A Jira patch must change at least one field' });
  }

  if (patch.summary !== undefined && patch.summary.trim().length === 0) {
    return failure({ code: 'invalid_patch', patch, message: 'Jira summary cannot be empty' });
  }

  if (patch.description !== undefined && patch.description !== null && !isAdfDocument(patch.description)) {
    return failure({ code: 'invalid_patch', patch, message: 'Jira description must be an ADF document or null' });
  }

  if (patch.labels !== undefined) {
    if (patch.labels.some(label => label.trim().length === 0)) {
      return failure({ code: 'invalid_patch', patch, message: 'Jira labels cannot be empty' });
    }
    if (new Set(patch.labels).size !== patch.labels.length) {
      return failure({ code: 'invalid_patch', patch, message: 'Jira labels must be unique' });
    }
  }

  if (patch.customFields !== undefined) {
    const invalidKey = Object.keys(patch.customFields).find(key => key.trim().length === 0);
    if (invalidKey !== undefined) {
      return failure({ code: 'invalid_patch', patch, message: 'Jira custom-field keys cannot be empty' });
    }
  }

  return success(patch);
}

/** A small invariant check; the complete shape is owned by @agentboard/contracts. */
function isAdfDocument(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const document = value as { version?: unknown; type?: unknown; content?: unknown };
  return document.version === 1 && document.type === 'doc' && Array.isArray(document.content);
}

export function findOpenQuestion(
  sessionId: string,
  questionId: string,
  turns: readonly ConversationTurn[],
): DomainResult<QuestionTurn, QuestionNotOpenError | MultipleUnansweredQuestionsError> {
  const invariant = assertQuestionInvariant(sessionId, turns);
  if (!invariant.ok) return invariant;
  const question = invariant.value.find(item => item.id === questionId);
  return question
    ? success(question)
    : failure({
      code: 'question_not_open',
      sessionId,
      questionId,
      message: `Question '${questionId}' is not open on session '${sessionId}'`,
    });
}

export function buildQuestionTurn(input: {
  id: string;
  sessionId: string;
  jobId: string;
  idempotencyKey: string;
  question: ConversationQuestion;
  createdAt: Date;
}): DomainResult<QuestionTurn, InvalidQuestionError> {
  const question = validateQuestion(input.question);
  if (!question.ok) return question;
  return success({
    kind: 'question',
    id: input.id,
    sessionId: input.sessionId,
    authorType: 'agent',
    prompt: question.value.prompt,
    rationale: question.value.rationale,
    expectedAnswer: question.value.expectedAnswer,
    evidence: [...question.value.evidence],
    status: 'open',
    jobId: input.jobId,
    idempotencyKey: input.idempotencyKey,
    createdAt: input.createdAt,
  });
}

export function buildAnswerTurn(input: {
  id: string;
  sessionId: string;
  questionId: string;
  idempotencyKey: string;
  answer: string;
  author: string;
  createdAt: Date;
}): DomainResult<AnswerTurn, InvalidQuestionError> {
  if (typeof input.answer !== 'string' || typeof input.author !== 'string') {
    return failure({ code: 'invalid_question', message: 'A human answer must contain text and an author' });
  }
  const answer = input.answer.trim();
  const author = input.author.trim();
  if (answer.length === 0) {
    return failure({ code: 'invalid_question', message: 'A human answer cannot be empty' });
  }
  if (author.length === 0) {
    return failure({ code: 'invalid_question', message: 'A human answer must have an author' });
  }
  return success({
    kind: 'answer',
    id: input.id,
    sessionId: input.sessionId,
    authorType: 'human',
    questionId: input.questionId,
    idempotencyKey: input.idempotencyKey,
    answer,
    author,
    createdAt: input.createdAt,
  });
}

export function hasOpenQuestion(turns: readonly ConversationTurn[]): boolean {
  return unansweredQuestions(turns).length > 0;
}

export type TransitionPolicyError = CollaborativeEditDomainError;
