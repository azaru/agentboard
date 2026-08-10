import type { Db } from '../../../types.js';
import {
  EvidenceReferenceSchema,
  type EvidenceReference,
} from '@agentboard/contracts';
import { z } from 'zod';
import { json, one, oneOrNull, parseJson } from './common.js';

const QuestionPayloadSchema = z.object({
  expectedAnswer: z.string().trim().min(1).max(10_000).optional(),
  evidence: z.array(EvidenceReferenceSchema).max(100),
}).strict();
const AnswerPayloadSchema = z.object({}).strict();

export type ConversationTurnType = 'question' | 'answer';

export interface ConversationTurnRow {
  id: string;
  session_id: string;
  project_id: string;
  sequence_no: number | string;
  turn_type: ConversationTurnType;
  question_id: string | null;
  job_id: string | null;
  idempotency_key: string;
  prompt: string | null;
  rationale: string | null;
  answer: string | null;
  payload: unknown;
  author: string;
  answered_at: Date | null;
  created_at: Date;
}

export interface ConversationQuestionTurn {
  id: string;
  sessionId: string;
  projectId: string;
  kind: 'question';
  authorType: 'agent';
  status: 'open' | 'answered';
  jobId: string;
  idempotencyKey: string;
  prompt: string;
  rationale: string;
  expectedAnswer?: string;
  evidence: EvidenceReference[];
  answeredAt: Date | null;
  author: string;
  createdAt: Date;
}

export interface ConversationAnswerTurn {
  id: string;
  sessionId: string;
  projectId: string;
  kind: 'answer';
  authorType: 'human';
  questionId: string;
  idempotencyKey: string;
  answer: string;
  author: string;
  createdAt: Date;
}

export type ConversationTurn = ConversationQuestionTurn | ConversationAnswerTurn;

export interface AppendConversationQuestionInput {
  id?: string;
  projectId: string;
  sessionId: string;
  jobId: string;
  idempotencyKey: string;
  prompt: string;
  rationale: string;
  payload: Record<string, unknown>;
  author: string;
}

export interface AnswerConversationQuestionInput {
  id?: string;
  projectId: string;
  sessionId: string;
  questionId: string;
  idempotencyKey: string;
  answer: string;
  payload: Record<string, unknown>;
  author: string;
}

export function rowToConversationTurn(row: ConversationTurnRow): ConversationTurn {
  if (row.turn_type === 'question') {
    const payload = parseJson(QuestionPayloadSchema, row.payload, 'conversation question payload');
    if (!row.job_id || !row.prompt || !row.rationale || row.question_id !== null || row.answer !== null) {
      throw new Error(`Invalid question turn persisted in PostgreSQL: ${row.id}`);
    }
    return {
      id: row.id,
      sessionId: row.session_id,
      projectId: row.project_id,
      kind: 'question',
      authorType: 'agent',
      status: row.answered_at === null ? 'open' : 'answered',
      jobId: row.job_id,
      idempotencyKey: row.idempotency_key,
      prompt: row.prompt,
      rationale: row.rationale,
      ...(payload.expectedAnswer === undefined ? {} : { expectedAnswer: payload.expectedAnswer }),
      evidence: payload.evidence,
      answeredAt: row.answered_at,
      author: row.author,
      createdAt: row.created_at,
    };
  }
  parseJson(AnswerPayloadSchema, row.payload, 'conversation answer payload');
  if (!row.question_id || !row.answer || row.job_id !== null || row.prompt !== null || row.rationale !== null) {
    throw new Error(`Invalid answer turn persisted in PostgreSQL: ${row.id}`);
  }
  return {
    id: row.id,
    sessionId: row.session_id,
    projectId: row.project_id,
    kind: 'answer',
    authorType: 'human',
    questionId: row.question_id,
    idempotencyKey: row.idempotency_key,
    answer: row.answer,
    author: row.author,
    createdAt: row.created_at,
  };
}

export async function appendConversationQuestion(
  db: Db,
  input: AppendConversationQuestionInput,
): Promise<ConversationTurn> {
  const payload = parseJson(QuestionPayloadSchema, input.payload, 'conversation question payload');
  // Locking the parent session serializes sequence allocation and makes the
  // partial unique index on open questions the final concurrency guard.
  const result = await db.query<ConversationTurnRow>(
    `WITH locked_session AS (
       SELECT id
       FROM collaborative_edit_sessions
       WHERE id = $2 AND project_id = $3
       FOR UPDATE
     ), next_sequence AS (
       SELECT COALESCE(MAX(t.sequence_no), 0) + 1 AS sequence_no
       FROM conversation_turns t
       JOIN locked_session s ON s.id = t.session_id
     )
     INSERT INTO conversation_turns
       (id, session_id, project_id, sequence_no, turn_type, job_id, idempotency_key,
        prompt, rationale, payload, author)
     SELECT COALESCE($1, gen_random_uuid()), $2, $3, sequence_no, 'question', $4, $5, $6, $7, $8, $9
     FROM next_sequence
     RETURNING *`,
    [
      input.id ?? null,
      input.sessionId,
      input.projectId,
      input.jobId,
      input.idempotencyKey,
      input.prompt,
      input.rationale,
      json(payload),
      input.author,
    ],
  );
  return rowToConversationTurn(one(result.rows, 'Conversation question'));
}

export async function answerConversationQuestion(
  db: Db,
  input: AnswerConversationQuestionInput,
): Promise<ConversationTurn | null> {
  const payload = parseJson(AnswerPayloadSchema, input.payload, 'conversation answer payload');
  // Closing the question and inserting its answer are one statement (and hence
  // one transaction from PostgreSQL's perspective).  A stale/foreign/already
  // answered question produces no inserted row.
  const result = await db.query<ConversationTurnRow>(
    `WITH locked_session AS (
       SELECT id
       FROM collaborative_edit_sessions
       WHERE id = $3 AND project_id = $4
       FOR UPDATE
     ), closed_question AS (
       UPDATE conversation_turns
       SET answered_at = now()
       FROM locked_session
       WHERE conversation_turns.id = $2
         AND conversation_turns.session_id = locked_session.id
         AND conversation_turns.project_id = $4
         AND turn_type = 'question' AND answered_at IS NULL
       RETURNING conversation_turns.id, conversation_turns.session_id, conversation_turns.project_id
     ), next_sequence AS (
       SELECT q.id AS question_id,
              q.session_id,
              q.project_id,
              COALESCE(MAX(t.sequence_no), 0) + 1 AS sequence_no
       FROM closed_question q
       LEFT JOIN conversation_turns t ON t.session_id = q.session_id
       GROUP BY q.id, q.session_id, q.project_id
     )
     INSERT INTO conversation_turns
       (id, session_id, project_id, sequence_no, turn_type, question_id, idempotency_key,
        answer, payload, author)
     SELECT COALESCE($1, gen_random_uuid()), session_id, project_id, sequence_no, 'answer', question_id, $5, $6, $7, $8
     FROM next_sequence
     RETURNING *`,
    [
      input.id ?? null,
      input.questionId,
      input.sessionId,
      input.projectId,
      input.idempotencyKey,
      input.answer,
      json(payload),
      input.author,
    ],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToConversationTurn(row) : null;
}

export async function findConversationTurnByIdempotencyKey(
  db: Db,
  input: { projectId: string; sessionId: string; idempotencyKey: string },
): Promise<ConversationTurn | null> {
  const result = await db.query<ConversationTurnRow>(
    `SELECT * FROM conversation_turns
     WHERE project_id = $1 AND session_id = $2 AND idempotency_key = $3
     LIMIT 1`,
    [input.projectId, input.sessionId, input.idempotencyKey],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToConversationTurn(row) : null;
}

export async function getConversationTurn(
  db: Db,
  input: { projectId: string; sessionId: string; turnId: string },
): Promise<ConversationTurn | null> {
  const result = await db.query<ConversationTurnRow>(
    `SELECT * FROM conversation_turns
     WHERE project_id = $1 AND session_id = $2 AND id = $3
     LIMIT 1`,
    [input.projectId, input.sessionId, input.turnId],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToConversationTurn(row) : null;
}

export async function getOpenConversationQuestion(
  db: Db,
  input: { projectId: string; sessionId: string },
): Promise<ConversationTurn | null> {
  const result = await db.query<ConversationTurnRow>(
    `SELECT * FROM conversation_turns
     WHERE project_id = $1 AND session_id = $2
       AND turn_type = 'question' AND answered_at IS NULL
     ORDER BY sequence_no
     LIMIT 1`,
    [input.projectId, input.sessionId],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToConversationTurn(row) : null;
}

export async function listConversationTurns(
  db: Db,
  input: { projectId: string; sessionId: string },
): Promise<ConversationTurn[]> {
  const result = await db.query<ConversationTurnRow>(
    `SELECT * FROM conversation_turns
     WHERE project_id = $1 AND session_id = $2
     ORDER BY sequence_no`,
    [input.projectId, input.sessionId],
  );
  return result.rows.map(rowToConversationTurn);
}
