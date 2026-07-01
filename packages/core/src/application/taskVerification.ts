import type pg from 'pg';
import { appendEvent } from '../events.js';
import { NotFoundError } from '../errors.js';
import { getProjectTask } from './taskUseCases.js';
import type { RunVerificationResult } from '../types.js';

function verificationTrust(verification: RunVerificationResult): 'self_reported' | 'attested' {
  return verification.trust ?? (verification.attestation?.verified ? 'attested' : 'self_reported');
}

export async function recordAttendedVerification(
  db: pg.Pool,
  input: {
    projectId: string;
    taskKey: string;
    verification: RunVerificationResult;
    reportedBy: string;
    branch?: string | null;
  },
): Promise<void> {
  const task = await getProjectTask(db, {
    projectId: input.projectId,
    taskKey: input.taskKey,
  });
  if (!task) throw new NotFoundError(`Task '${input.taskKey}' not found in project '${input.projectId}'`);

  const branch = cleanString(input.branch);
  const branchRun = branch ? parseAgentboardBranch(branch) : null;
  const matchingRunPrefix = branchRun?.taskKey === input.taskKey ? branchRun.runIdPrefix : null;
  const runId = matchingRunPrefix
    ? await findTaskRunByPrefix(db, task.id, matchingRunPrefix)
    : null;

  await appendEvent(db, {
    type: input.verification.passed ? 'workflow.verify_passed' : 'workflow.verify_failed',
    projectId: input.projectId,
    taskId: task.id,
    runId: runId ?? undefined,
    actor: input.reportedBy,
    payload: {
      checks: input.verification.checks ?? [],
      exitCode: input.verification.exitCode ?? null,
      reason: input.verification.passed ? null : 'verify failed',
      reportedBy: input.reportedBy,
      principal: input.reportedBy,
      source: 'attended-cli',
      trust: verificationTrust(input.verification),
      attestation: input.verification.attestation ?? null,
      branch: branch ?? null,
      runIdPrefix: matchingRunPrefix,
    },
  });
}

const AGENTBOARD_BRANCH_RE = /^agentboard\/(?<taskKey>.+)-(?<run>[0-9a-f]{8})$/;

function cleanString(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function parseAgentboardBranch(branch: string): { taskKey: string; runIdPrefix: string } | null {
  const match = AGENTBOARD_BRANCH_RE.exec(branch);
  if (!match?.groups?.['taskKey'] || !match.groups['run']) return null;
  return {
    taskKey: match.groups['taskKey'],
    runIdPrefix: match.groups['run'],
  };
}

async function findTaskRunByPrefix(
  db: pg.Pool,
  taskId: string,
  runIdPrefix: string,
): Promise<string | null> {
  const res = await db.query<{ id: string }>(
    `SELECT id
     FROM runs
     WHERE task_id = $1
       AND replace(id::text, '-', '') LIKE $2
     ORDER BY created_at DESC
     LIMIT 1`,
    [taskId, `${runIdPrefix}%`],
  );
  return res.rows[0]?.id ?? null;
}
