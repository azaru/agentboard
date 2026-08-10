import { z } from 'zod';
import {
  IsoDateTimeStringSchema,
  NonEmptyStringSchema,
} from './common.js';
import { CollaborativeEditStageKindSchema } from './collaborative-edit.js';
import { ExecutionStageKindSchema } from './execution.js';
import {
  RepositoryMappingInputSchema,
  RepositoryMappingSchema,
} from './repositories.js';

export const RunnerCapabilityKindSchema = z.enum([
  'collaborative_edit',
  'execution',
]);

export const RunnerCapabilitySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('collaborative_edit'),
    stages: z.array(CollaborativeEditStageKindSchema).min(1).max(2),
  }).strict(),
  z.object({
    kind: z.literal('execution'),
    stages: z.array(ExecutionStageKindSchema).min(1),
  }).strict(),
]);

const PairingCodeSchema = NonEmptyStringSchema.max(128);
const RunnerTokenSchema = NonEmptyStringSchema.max(4_096);

/** Admin-side one-time pairing request. The project is carried by the route. */
export const RunnerPairingCreateInputSchema = z.object({
  name: NonEmptyStringSchema.max(255),
  expiresInSeconds: z.number().int().min(60).max(86_400).optional(),
}).strict();

/** The code is shown once to an administrator and exchanged by the runner. */
export const RunnerPairingCreatedSchema = z.object({
  pairingId: NonEmptyStringSchema,
  pairingCode: PairingCodeSchema,
  expiresAt: IsoDateTimeStringSchema,
}).strict();

export const RunnerRegistrationInputSchema = z.object({
  runnerKey: NonEmptyStringSchema.max(255),
  name: NonEmptyStringSchema.max(255),
  runnerVersion: NonEmptyStringSchema.max(100),
  protocolVersion: NonEmptyStringSchema.max(100),
  capabilities: z.array(RunnerCapabilitySchema).min(1).max(10),
}).strict();

/** Runner-side exchange consumes a one-time admin pairing code. */
export const RunnerPairingExchangeInputSchema = RunnerRegistrationInputSchema.extend({
  pairingCode: PairingCodeSchema,
}).strict();

export const RunnerRegistrationSchema = z.object({
  id: NonEmptyStringSchema,
  projectId: NonEmptyStringSchema,
  runnerKey: NonEmptyStringSchema.max(255),
  name: NonEmptyStringSchema.max(255),
  runnerVersion: NonEmptyStringSchema.max(100),
  protocolVersion: NonEmptyStringSchema.max(100),
  capabilities: z.array(RunnerCapabilitySchema).min(1).max(10),
  status: z.enum(['active', 'offline', 'revoked']),
  lastSeenAt: IsoDateTimeStringSchema.nullable(),
  createdAt: IsoDateTimeStringSchema,
  updatedAt: IsoDateTimeStringSchema,
}).strict();

export const RunnerHeartbeatInputSchema = z.object({
  capabilities: z.array(RunnerCapabilitySchema).min(1).max(10).optional(),
}).strict();

export const RunnerPairingExchangeResultSchema = z.object({
  runner: RunnerRegistrationSchema,
  runnerToken: RunnerTokenSchema,
}).strict();

export const RunnerRepositoryMappingInputSchema = RepositoryMappingInputSchema;
export const RunnerRepositoryMappingSchema = RepositoryMappingSchema;

export type RunnerCapabilityKind = z.infer<typeof RunnerCapabilityKindSchema>;
export type RunnerCapability = z.infer<typeof RunnerCapabilitySchema>;
export type RunnerPairingCreateInput = z.infer<typeof RunnerPairingCreateInputSchema>;
export type RunnerPairingCreated = z.infer<typeof RunnerPairingCreatedSchema>;
export type RunnerRegistrationInput = z.infer<typeof RunnerRegistrationInputSchema>;
export type RunnerPairingExchangeInput = z.infer<typeof RunnerPairingExchangeInputSchema>;
export type RunnerRegistration = z.infer<typeof RunnerRegistrationSchema>;
export type RunnerHeartbeatInput = z.infer<typeof RunnerHeartbeatInputSchema>;
export type RunnerPairingExchangeResult = z.infer<typeof RunnerPairingExchangeResultSchema>;
export type RunnerRepositoryMappingInput = z.infer<typeof RunnerRepositoryMappingInputSchema>;
export type RunnerRepositoryMapping = z.infer<typeof RunnerRepositoryMappingSchema>;
