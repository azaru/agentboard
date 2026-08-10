import { describe, expect, it } from 'vitest';
import { failure } from './result.js';
import {
  assertQuestionInvariant,
  canTransition,
  findOpenQuestion,
  transitionSession,
  validatePatch,
} from './transitions.js';
import type {
  CollaborativeEditSession,
  ConversationTurn,
} from './types.js';

const jiraIssue = {
  provider: 'jira' as const,
  siteUrl: 'https://acme.atlassian.net',
  projectKey: 'APP',
  issueKey: 'APP-1',
  issueId: '100',
};

function session(status: CollaborativeEditSession['status'] = 'queued'): CollaborativeEditSession {
  const now = new Date('2026-08-10T10:00:00.000Z');
  return {
    id: 'session-1',
    projectId: 'project-1',
    createdBy: 'alice',
    jiraIntegrationId: 'jira-integration-1',
    stage: 'business_refinement',
    jiraIssue,
    status,
    baseJiraRevision: { revision: '1', hash: 'hash-1' },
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
    startIdempotencyKey: 'start-1',
    createdAt: now,
    updatedAt: now,
    version: 0,
  };
}

function question(id: string): ConversationTurn {
  return {
    kind: 'question',
    id,
    sessionId: 'session-1',
    authorType: 'agent',
    prompt: `Question ${id}`,
    rationale: 'The available context does not decide this.',
    evidence: [],
    status: 'open',
    jobId: `job-${id}`,
    idempotencyKey: `question:${id}`,
    createdAt: new Date('2026-08-10T10:00:00.000Z'),
  };
}

function answer(id: string, questionId: string): ConversationTurn {
  return {
    kind: 'answer',
    id,
    sessionId: 'session-1',
    authorType: 'human',
    questionId,
    idempotencyKey: `answer:${id}`,
    answer: 'Answered',
    author: 'alice',
    createdAt: new Date('2026-08-10T10:01:00.000Z'),
  };
}

describe('CollaborativeEdit domain transitions', () => {
  it('allows only the product-reset lifecycle transitions', () => {
    expect(canTransition('queued', 'agent_working')).toBe(true);
    expect(canTransition('agent_working', 'needs_human')).toBe(true);
    expect(canTransition('needs_human', 'agent_working')).toBe(true);
    expect(canTransition('agent_working', 'draft_ready')).toBe(true);
    expect(canTransition('draft_ready', 'publishing')).toBe(true);
    expect(canTransition('publishing', 'completed')).toBe(true);
    expect(canTransition('publishing', 'failed')).toBe(true);
    expect(canTransition('completed', 'agent_working')).toBe(false);
    expect(canTransition('failed', 'publishing')).toBe(false);
  });

  it('returns a discriminated illegal-transition error instead of throwing', () => {
    const result = transitionSession(session('queued'), 'draft_ready', new Date());

    expect(result).toEqual(failure({
      code: 'illegal_transition',
      sessionId: 'session-1',
      from: 'queued',
      to: 'draft_ready',
      message: "Session 'session-1' cannot transition from 'queued' to 'draft_ready'",
    }));
  });

  it('enforces one unanswered question and allows a question only after its answer', () => {
    const twoQuestions = assertQuestionInvariant('session-1', [question('q-1'), question('q-2')]);
    expect(twoQuestions.ok).toBe(false);
    if (!twoQuestions.ok) {
      expect(twoQuestions.error.code).toBe('multiple_unanswered_questions');
      expect(twoQuestions.error.questionIds).toEqual(['q-1', 'q-2']);
    }

    const oneAnswered = assertQuestionInvariant('session-1', [question('q-1'), answer('a-1', 'q-1')]);
    expect(oneAnswered).toEqual({ ok: true, value: [] });
    const open = findOpenQuestion('session-1', 'q-1', [question('q-1'), answer('a-1', 'q-1')]);
    expect(open.ok).toBe(false);
    if (!open.ok) expect(open.error.code).toBe('question_not_open');
  });

  it('rejects unconstrained, no-op, or plain-text Jira patches', () => {
    expect(validatePatch({}).ok).toBe(false);
    expect(validatePatch({ summary: '   ' }).ok).toBe(false);
    expect(validatePatch({ labels: ['one', 'one'] }).ok).toBe(false);
    const unknown = validatePatch({ summary: 'ok', acceptanceCriteria: 'not allowed' } as never);
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.error.code).toBe('invalid_patch');
    const plainText = validatePatch({ description: 'plain text' } as never);
    expect(plainText.ok).toBe(false);
    expect(validatePatch({
      summary: 'A useful title',
      description: { version: 1, type: 'doc', content: [] },
      labels: ['refined'],
    }).ok).toBe(true);
    expect(validatePatch({ description: null }).ok).toBe(true);
  });
});
