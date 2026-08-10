import { z } from 'zod';
import {
  IsoDateTimeStringSchema,
  NonEmptyStringSchema,
} from './common.js';
import { EvidenceReferenceSchema } from './repositories.js';

export const ConversationAuthorTypeSchema = z.enum(['agent', 'human']);

/** The runner returns this body; the server adds turn/session identity. */
export const ConversationQuestionSchema = z.object({
  prompt: NonEmptyStringSchema.max(10_000),
  rationale: NonEmptyStringSchema.max(10_000),
  expectedAnswer: NonEmptyStringSchema.max(10_000).optional(),
  evidence: z.array(EvidenceReferenceSchema).max(100),
}).strict();

export const ConversationQuestionTurnSchema = z.object({
  id: NonEmptyStringSchema,
  sessionId: NonEmptyStringSchema,
  kind: z.literal('question'),
  authorType: z.literal('agent'),
  prompt: NonEmptyStringSchema.max(10_000),
  rationale: NonEmptyStringSchema.max(10_000),
  expectedAnswer: NonEmptyStringSchema.max(10_000).optional(),
  evidence: z.array(EvidenceReferenceSchema).max(100),
  status: z.enum(['open', 'answered']),
  createdAt: IsoDateTimeStringSchema,
}).strict();

export const ConversationAnswerTurnSchema = z.object({
  id: NonEmptyStringSchema,
  sessionId: NonEmptyStringSchema,
  kind: z.literal('answer'),
  authorType: z.literal('human'),
  questionId: NonEmptyStringSchema,
  answer: NonEmptyStringSchema.max(20_000),
  createdAt: IsoDateTimeStringSchema,
}).strict();

export const ConversationTurnSchema = z.discriminatedUnion('kind', [
  ConversationQuestionTurnSchema,
  ConversationAnswerTurnSchema,
]);

export type ConversationAuthorType = z.infer<typeof ConversationAuthorTypeSchema>;
export type ConversationQuestion = z.infer<typeof ConversationQuestionSchema>;
export type ConversationQuestionTurn = z.infer<typeof ConversationQuestionTurnSchema>;
export type ConversationAnswerTurn = z.infer<typeof ConversationAnswerTurnSchema>;
export type ConversationTurn = z.infer<typeof ConversationTurnSchema>;
