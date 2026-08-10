import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../../../types.js';
import {
  RunnerRegistrationInputSchema,
  type RunnerCapability,
} from '@agentboard/contracts';
import { json, one, oneOrNull, parseJson } from './common.js';
import {
  registerRunner,
  type RegisterRunnerInput,
  type RunnerRegistration,
} from './runnerRegistrations.js';

const CapabilitiesSchema = RunnerRegistrationInputSchema.shape.capabilities;

export interface RunnerPairingRow {
  id: string;
  project_id: string;
  code_hash: string;
  expires_at: Date;
  consumed_at: Date | null;
  consumed_by_runner_id: string | null;
  created_by: string;
  name: string;
  created_at: Date;
}

export interface RunnerPairing {
  id: string;
  projectId: string;
  codeHash: string;
  expiresAt: Date;
  consumedAt: Date | null;
  consumedByRunnerId: string | null;
  createdBy: string;
  name: string;
  createdAt: Date;
}

export interface CreateRunnerPairingInput {
  projectId: string;
  codeHash: string;
  expiresAt: Date;
  createdBy: string;
  name: string;
}

export interface ExchangeRunnerPairingInput {
  codeHash: string;
  runnerKey: string;
  name: string;
  runnerVersion: string;
  protocolVersion: string;
  capabilities: readonly RunnerCapability[];
}

export interface ExchangeRunnerPairingResult {
  runner: RunnerRegistration;
  runnerToken: string;
}

/** Hash pairing codes before handing them to persistence or a lookup query. */
export function hashRunnerPairingCode(code: string): string {
  return createHash('sha256').update(code, 'utf8').digest('hex');
}

function rowToRunnerPairing(row: RunnerPairingRow): RunnerPairing {
  return {
    id: row.id,
    projectId: row.project_id,
    codeHash: row.code_hash,
    expiresAt: row.expires_at,
    consumedAt: row.consumed_at,
    consumedByRunnerId: row.consumed_by_runner_id,
    createdBy: row.created_by,
    name: row.name,
    createdAt: row.created_at,
  };
}

export async function createRunnerPairing(
  db: Db,
  input: CreateRunnerPairingInput,
): Promise<RunnerPairing> {
  if (!/^[0-9a-f]{64}$/.test(input.codeHash)) throw new Error('codeHash must be a lowercase SHA-256 digest');
  if (input.expiresAt.getTime() <= Date.now()) throw new Error('expiresAt must be in the future');
  const result = await db.query<RunnerPairingRow>(
    `INSERT INTO runner_pairings
       (project_id, code_hash, expires_at, created_by, name)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [input.projectId, input.codeHash, input.expiresAt, input.createdBy, input.name],
  );
  return rowToRunnerPairing(one(result.rows, 'Runner pairing'));
}

export async function getRunnerPairing(
  db: Db,
  input: { projectId: string; pairingId: string },
): Promise<RunnerPairing | null> {
  const result = await db.query<RunnerPairingRow>(
    `SELECT * FROM runner_pairings WHERE project_id = $1 AND id = $2 LIMIT 1`,
    [input.projectId, input.pairingId],
  );
  const row = oneOrNull(result.rows);
  return row ? rowToRunnerPairing(row) : null;
}

function newRunnerToken(): { token: string; tokenHash: string } {
  const token = `ab_runner_${randomBytes(32).toString('base64url')}`;
  return {
    token,
    tokenHash: createHash('sha256').update(token, 'utf8').digest('hex'),
  };
}

async function inTransaction<T>(db: Db, work: (tx: Db) => Promise<T>): Promise<T> {
  // A PoolClient is already owned by its caller and must not be committed here.
  if (!('totalCount' in db)) return work(db);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const value = await work(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Consume a pairing code and create its project-scoped API key and runner in
 * one transaction. The globally unique hash means the runner route does not
 * need to know a project before lookup; FOR UPDATE plus the consumed CAS
 * makes concurrent exchanges resolve to one winner.
 */
export async function exchangeRunnerPairing(
  db: Db,
  input: ExchangeRunnerPairingInput,
): Promise<ExchangeRunnerPairingResult> {
  const registrationInput = parseJson(
    RunnerRegistrationInputSchema,
    {
      runnerKey: input.runnerKey,
      name: input.name,
      runnerVersion: input.runnerVersion,
      protocolVersion: input.protocolVersion,
      capabilities: input.capabilities,
    },
    'runner pairing registration',
  );
  const capabilities = parseJson(CapabilitiesSchema, registrationInput.capabilities, 'runner capabilities');

  return inTransaction(db, async tx => {
    const locked = await tx.query<RunnerPairingRow>(
      `SELECT * FROM runner_pairings WHERE code_hash = $1 FOR UPDATE`,
      [input.codeHash],
    );
    const pairing = oneOrNull(locked.rows);
    if (!pairing) throw new Error('Runner pairing was not found');
    if (pairing.consumed_at !== null) throw new Error('Runner pairing has already been consumed');
    if (pairing.expires_at.getTime() <= Date.now()) throw new Error('Runner pairing has expired');

    // Serialize key rotation for a runner identity in this project. The
    // project lock also prevents two pairings from rotating the same runner
    // concurrently while the registration upsert is in flight.
    await tx.query(
      `SELECT id FROM projects WHERE id = $1 FOR UPDATE`,
      [pairing.project_id],
    );
    const previous = await tx.query<{ api_key_id: string | null }>(
      `SELECT api_key_id
       FROM runner_registrations
       WHERE project_id = $1 AND runner_key = $2
       FOR UPDATE`,
      [pairing.project_id, registrationInput.runnerKey],
    );
    const previousApiKeyId = previous.rows[0]?.api_key_id ?? null;

    const runnerToken = newRunnerToken();
    const capabilityScopes = [...new Set(capabilities.map(capability => capability.kind))];
    const apiKey = await tx.query<{ id: string }>(
      `INSERT INTO api_keys (name, token_hash, role, project_id, capabilities)
       VALUES ($1, $2, 'worker', $3, $4)
       RETURNING id`,
      [`runner:${registrationInput.name}`, runnerToken.tokenHash, pairing.project_id, json(capabilityScopes)],
    );
    const runnerInput: RegisterRunnerInput = {
      projectId: pairing.project_id,
      apiKeyId: one(apiKey.rows, 'Runner API key').id,
      runnerKey: registrationInput.runnerKey,
      name: registrationInput.name,
      runnerVersion: registrationInput.runnerVersion,
      protocolVersion: registrationInput.protocolVersion,
      capabilities,
    };
    const runner = await registerRunner(tx, runnerInput);
    const consumed = await tx.query<RunnerPairingRow>(
      `UPDATE runner_pairings
       SET consumed_at = now(), consumed_by_runner_id = $2
       WHERE id = $1 AND consumed_at IS NULL AND expires_at > now()
       RETURNING *`,
      [pairing.id, runner.id],
    );
    if (consumed.rows.length !== 1) {
      throw new Error('Runner pairing could not be consumed');
    }
    if (previousApiKeyId && previousApiKeyId !== runnerInput.apiKeyId) {
      await tx.query(
        `DELETE FROM api_keys old_key
         WHERE old_key.id = $1
           AND NOT EXISTS (
             SELECT 1 FROM runner_registrations r WHERE r.api_key_id = old_key.id
           )`,
        [previousApiKeyId],
      );
    }
    return { runner, runnerToken: runnerToken.token };
  });
}
