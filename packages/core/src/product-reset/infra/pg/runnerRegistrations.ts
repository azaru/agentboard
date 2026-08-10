import type { Db } from '../../../types.js';
import { z } from 'zod';
import {
  JsonObjectSchema,
  RunnerCapabilitySchema,
  type RunnerCapability,
} from '@agentboard/contracts';
import { json, one, oneOrNull, parseJson } from './common.js';

const CapabilityArraySchema = z.array(RunnerCapabilitySchema).min(1).max(10);

export type RunnerRegistrationStatus = 'active' | 'offline' | 'revoked';

export interface RunnerRegistrationRow {
  id: string;
  project_id: string;
  api_key_id: string | null;
  runner_key: string;
  name: string;
  runner_version: string;
  protocol_version: string;
  capabilities: unknown;
  status: RunnerRegistrationStatus;
  metadata: unknown;
  last_seen_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface RunnerRegistration {
  id: string;
  projectId: string;
  apiKeyId: string | null;
  runnerKey: string;
  name: string;
  runnerVersion: string;
  protocolVersion: string;
  capabilities: readonly RunnerCapability[];
  status: RunnerRegistrationStatus;
  metadata: Record<string, unknown>;
  lastSeenAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RegisterRunnerInput {
  projectId: string;
  apiKeyId?: string | null;
  runnerKey: string;
  name: string;
  runnerVersion?: string;
  protocolVersion?: string;
  capabilities: readonly RunnerCapability[];
  metadata?: Record<string, unknown>;
}

export function rowToRunnerRegistration(row: RunnerRegistrationRow): RunnerRegistration {
  const capabilities = parseJson(CapabilityArraySchema, row.capabilities, 'runner capabilities');
  return {
    id: row.id,
    projectId: row.project_id,
    apiKeyId: row.api_key_id,
    runnerKey: row.runner_key,
    name: row.name,
    runnerVersion: row.runner_version,
    protocolVersion: row.protocol_version,
    capabilities,
    status: row.status,
    metadata: parseJson(JsonObjectSchema, row.metadata, 'runner metadata'),
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function registerRunner(
  db: Db,
  input: RegisterRunnerInput,
): Promise<RunnerRegistration> {
  const capabilities = parseJson(CapabilityArraySchema, input.capabilities, 'runner capabilities');
  const metadata = parseJson(JsonObjectSchema, input.metadata ?? {}, 'runner metadata');
  const result = await db.query<RunnerRegistrationRow>(
    `INSERT INTO runner_registrations
       (project_id, api_key_id, runner_key, name, runner_version, protocol_version,
        capabilities, metadata, last_seen_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
     ON CONFLICT (project_id, runner_key) DO UPDATE
       SET api_key_id = EXCLUDED.api_key_id,
           name = EXCLUDED.name,
           runner_version = EXCLUDED.runner_version,
           protocol_version = EXCLUDED.protocol_version,
           capabilities = EXCLUDED.capabilities,
           metadata = EXCLUDED.metadata,
           status = 'active',
           last_seen_at = now(),
           updated_at = now()
     RETURNING *`,
    [
      input.projectId,
      input.apiKeyId ?? null,
      input.runnerKey,
      input.name,
      input.runnerVersion ?? 'unknown',
      input.protocolVersion ?? 'product-reset/1',
      json(capabilities),
      json(metadata),
    ],
  );
  return rowToRunnerRegistration(one(result.rows, 'Runner registration'));
}

export async function getRunnerRegistration(
  db: Db,
  input: { projectId: string; runnerIdOrKey: string },
): Promise<RunnerRegistration | null> {
  const result = await db.query<RunnerRegistrationRow>(
    `SELECT * FROM runner_registrations
     WHERE project_id = $1 AND (id::text = $2 OR runner_key = $2)
     LIMIT 1`,
    [input.projectId, input.runnerIdOrKey],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToRunnerRegistration(row) : null;
}

/** Resolves the project-scoped runner bound to the authenticated API key. */
export async function getRunnerRegistrationByApiKey(
  db: Db,
  input: { projectId: string; apiKeyId: string },
): Promise<RunnerRegistration | null> {
  const result = await db.query<RunnerRegistrationRow>(
    `SELECT * FROM runner_registrations
     WHERE project_id = $1 AND api_key_id = $2 AND status = 'active'`,
    [input.projectId, input.apiKeyId],
  );
  if (result.rows.length > 1) {
    throw new Error('Multiple active runner registrations are bound to the API key');
  }
  const row = oneOrNull(result.rows);
  return row ? rowToRunnerRegistration(row) : null;
}

export async function heartbeatRunner(
  db: Db,
  input: { projectId: string; runnerId: string; capabilities?: readonly RunnerCapability[] },
): Promise<RunnerRegistration | null> {
  const capabilities = input.capabilities === undefined
    ? undefined
    : parseJson(CapabilityArraySchema, input.capabilities, 'runner capabilities');
  const result = await db.query<RunnerRegistrationRow>(
    `UPDATE runner_registrations
     SET last_seen_at = now(),
         capabilities = COALESCE($3, capabilities),
         updated_at = now()
     WHERE project_id = $1 AND id = $2 AND status = 'active'
     RETURNING *`,
    [input.projectId, input.runnerId, capabilities === undefined ? null : json(capabilities)],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToRunnerRegistration(row) : null;
}

export async function setRunnerRegistrationStatus(
  db: Db,
  input: { projectId: string; runnerId: string; status: RunnerRegistrationStatus },
): Promise<RunnerRegistration | null> {
  const result = await db.query<RunnerRegistrationRow>(
    `UPDATE runner_registrations
     SET status = $1, updated_at = now()
     WHERE project_id = $2 AND id = $3
     RETURNING *`,
    [input.status, input.projectId, input.runnerId],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToRunnerRegistration(row) : null;
}

export async function listRunnerRegistrations(
  db: Db,
  projectId: string,
): Promise<RunnerRegistration[]> {
  const result = await db.query<RunnerRegistrationRow>(
    `SELECT * FROM runner_registrations
     WHERE project_id = $1
     ORDER BY name, runner_key`,
    [projectId],
  );
  return result.rows.map(rowToRunnerRegistration);
}
