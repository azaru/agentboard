import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { Db } from '../../../types.js';
import type { RunnerCapability } from '@agentboard/contracts';
import {
  answerConversationQuestion,
  appendConversationQuestion,
} from './conversationTurns.js';
import {
  createCollaborativeEditSession,
  rowToCollaborativeEditSession,
  saveCollaborativeEditProposal,
} from './collaborativeEditSessions.js';
import { claimAgentJobs, markAgentJobSucceeded } from './agentJobs.js';
import { claimOutboxJobs, markOutboxJobFailed, markOutboxJobSucceeded, enqueueOutboxJob, retryOutboxJob, rowToOutboxJob } from './outboxJobs.js';
import { getRunnerRegistrationByApiKey, registerRunner } from './runnerRegistrations.js';
import { upsertProjectRepository } from './projectRepositories.js';
import { upsertJiraWorkItem } from './jiraWorkItems.js';
import {
  getAuthenticatedRunner,
  listRepositories,
} from './productResetPersistence.js';
import { capabilityAllows, runnerCapabilityAllows } from '../../application/runnerCapabilities.js';
import { createPairing } from './productResetPersistence.js';

const migrationPath = fileURLToPath(new URL('../../../../migrations/028_product_reset_walking_skeleton.sql', import.meta.url));

describe('product-reset persistence migration', () => {
  const sql = readFileSync(migrationPath, 'utf8');

  it('defines the final durable product-reset tables and scoped foreign keys', () => {
    for (const table of [
      'jira_work_items',
      'collaborative_edit_sessions',
      'conversation_turns',
      'agent_jobs',
      'runner_registrations',
      'runner_pairings',
      'project_repositories',
      'outbox_jobs',
      'execution_sessions',
    ]) {
      expect(sql).toMatch(new RegExp(`create table ${table}\\b`, 'i'));
    }
    expect(sql).toMatch(/references projects\(id\) on delete cascade/i);
    expect(sql).toMatch(/references project_integrations\s*\(id, project_id\)\s*on delete cascade/i);
    expect(sql).toMatch(/references api_keys\s*\(id, project_id\)\s*on delete restrict/i);
    expect(sql).not.toMatch(/local_path|local_root|clone_path/i);
    expect(sql).not.toMatch(/acceptance\.json|refined-spec|tech-spec|context_docs/i);
  });

  it('enforces one open question per session and idempotent Jira identities', () => {
    expect(sql).toMatch(/unique \(project_id, provider, external_id\)/i);
    expect(sql).toMatch(/unique \(project_id, provider, external_key\)/i);
    expect(sql).toMatch(/conversation_turns_one_open_question_idx[\s\S]*?where turn_type = 'question' and answered_at is null/i);
    expect(sql).toMatch(/conversation_turns_one_answer_per_question_idx/i);
    expect(sql).toMatch(/status <> 'completed'[\s\S]*or \(proposed_patch is null/i);
    expect(sql).toMatch(/active_question_id, id\) references conversation_turns\(id, session_id\)/i);
    expect(sql).toMatch(/foreign key \(job_id, project_id\) references agent_jobs\(id, project_id\)/i);
    expect(sql).toMatch(/unique \(project_id, jira_work_item_id, start_idempotency_key\)/i);
    expect(sql).toMatch(/proposed_patch is null and proposal_id is null/i);
    expect(sql).toMatch(/publication_job_id is null and publication_idempotency_key is null/i);
    expect(sql).toMatch(/last_published_proposal_id/i);
    expect(sql).toMatch(/last_published_expected_revision/i);
    expect(sql).toMatch(/stage in \('business_refinement', 'technical_resolution'\)[\s\S]*collaborative_edit_session_id is not null/i);
    expect(sql).toMatch(/payload = jsonb_build_object[\s\S]*'primitive'[\s\S]*'sessionId'[\s\S]*'stage'/i);
    expect(sql).toMatch(/unique \(code_hash\)/i);
    expect(sql).toMatch(/code_hash ~ '\^\[0-9a-f\]\{64\}\$'/i);
    expect(sql).toMatch(/consumed_by_runner_id/i);
    expect(sql).toMatch(/result_jira_revision/i);
    expect(sql).toMatch(/payload \?& array\['jiraIssue', 'workspaceUrl'\]/i);
    expect(sql).toMatch(/jsonb_array_length\(capabilities\) > 0/i);
    expect(sql).toMatch(/unique \(api_key_id\)/i);
  });

  it('contains fenced SKIP LOCKED queues and dead-letter-compatible outbox state', () => {
    expect(sql).not.toMatch(/for update skip locked/i);
    // Claim SQL lives in the repository so it can be parameterized and tested;
    // the migration still exposes the lease/fence columns and claim indexes.
    expect(sql).toMatch(/lease_owner text/i);
    expect(sql).toMatch(/lease_expires_at timestamptz/i);
    expect(sql).toMatch(/fence_token uuid/i);
    expect(sql).toMatch(/dead_lettered_at timestamptz/i);
    expect(sql).toMatch(/status in \('pending', 'running', 'succeeded', 'failed', 'dead_letter'\)/i);
  });
});

describe('product-reset persistence application boundary', () => {
  function fakePool(rows: unknown[]): Db {
    return { query: vi.fn().mockResolvedValue({ rows, rowCount: rows.length }) } as unknown as Db;
  }

  const collaborative: RunnerCapability = {
    kind: 'collaborative_edit',
    stages: ['business_refinement', 'technical_resolution'],
  };

  it('treats an empty API-key scope as no capability', () => {
    expect(capabilityAllows([], 'collaborative_edit')).toBe(false);
    expect(capabilityAllows(['execution'], 'collaborative_edit')).toBe(false);
    expect(capabilityAllows(['collaborative_edit'], 'collaborative_edit')).toBe(true);
  });

  it('checks runner primitive and stage independently', () => {
    expect(runnerCapabilityAllows([collaborative], 'collaborative_edit', 'business_refinement')).toBe(true);
    expect(runnerCapabilityAllows([collaborative], 'collaborative_edit', 'implementation')).toBe(false);
    expect(runnerCapabilityAllows([collaborative], 'execution', 'implementation')).toBe(false);
  });

  it('stores only a hash and returns the pairing secret once', async () => {
    const pool = fakePool([{
      id: 'pair-1', project_id: 'project-1', code_hash: '0'.repeat(64),
      expires_at: new Date(Date.now() + 60_000), consumed_at: null, consumed_by_runner_id: null,
      created_by: 'admin-1', name: 'runner', created_at: new Date(),
    }]);
    const created = await createPairing(pool, {
      projectId: 'project-1', createdBy: 'admin-1', name: 'runner',
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(created.pairingCode).toMatch(/^ab_pair_/);
    const params = (pool.query as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1] as unknown[];
    expect(params[1]).toMatch(/^[0-9a-f]{64}$/);
    expect(params[1]).not.toBe(created.pairingCode);
  });

  it('requires a project-scoped active runner bound to the API key', async () => {
    const pool = fakePool([{
      id: 'runner-1', project_id: 'project-1', api_key_id: 'key-1', runner_key: 'customer-runner',
      name: 'runner', runner_version: '1', protocol_version: 'product-reset/1',
      capabilities: [collaborative], status: 'active', metadata: {}, last_seen_at: null,
      created_at: new Date(), updated_at: new Date(),
    }]);
    const found = await getAuthenticatedRunner(pool, { projectId: 'project-1', apiKeyId: 'key-1', runnerId: 'runner-1' });
    expect(found?.registration.id).toBe('runner-1');
    expect((pool.query as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1]).toEqual(['project-1', 'runner-1']);
  });

  it('resolves a claim owner by the unique project-scoped API-key binding', async () => {
    const pool = fakePool([{
      id: 'runner-1', project_id: 'project-1', api_key_id: 'key-1', runner_key: 'customer-runner',
      name: 'runner', runner_version: '1', protocol_version: 'product-reset/1',
      capabilities: [collaborative], status: 'active', metadata: {}, last_seen_at: null,
      created_at: new Date(), updated_at: new Date(),
    }]);
    const found = await getAuthenticatedRunner(pool, { projectId: 'project-1', apiKeyId: 'key-1' });
    expect(found?.registration.id).toBe('runner-1');
    expect(found?.apiKeyId).toBe('key-1');
  });

  it('maps repository identity without accepting a local path', async () => {
    const pool = fakePool([{
      id: 'repo-1', project_id: 'project-1', integration_id: 'github-1', external_id: '42',
      owner: 'acme', name: 'app', full_name: 'acme/app', web_url: 'https://github.com/acme/app',
      mapping_key: 'main', default_branch: 'main', enabled: true,
      metadata: {}, created_at: new Date(), updated_at: new Date(),
    }]);
    const repositories = await listRepositories(pool, { projectId: 'project-1', enabledOnly: true });
    expect(repositories[0]).toMatchObject({ mappingKey: 'main', repository: { fullName: 'acme/app' } });
    expect(JSON.stringify(repositories[0])).not.toContain('path');
  });
});

describe('product-reset PostgreSQL repositories', () => {
  function dbReturning<T>(rows: T[]) {
    const query = vi.fn(async (..._args: unknown[]) => ({ rows }));
    return { db: { query } as unknown as Db, query };
  }

  it('upserts a Jira identity without storing a ticket copy', async () => {
    const { db, query } = dbReturning([jiraRow()]);
    await upsertJiraWorkItem(db, {
      projectId: 'project-1',
      integrationId: 'integration-1',
      siteUrl: 'https://acme.atlassian.net',
      projectKey: 'APP',
      externalId: '10001',
      externalKey: 'APP-1',
      revision: '17',
      revisionHash: 'hash-17',
    });
    expect(query.mock.calls[0]?.[0]).toContain('ON CONFLICT (project_id, provider, external_id)');
    expect(query.mock.calls[0]?.[0]).toContain('WHERE jira_work_items.integration_id = EXCLUDED.integration_id');
    expect(query.mock.calls[0]?.[0]).toContain('jira_work_items.site_url = EXCLUDED.site_url');
    expect(query.mock.calls[0]?.[1]).toEqual([
      'project-1', 'integration-1', 'https://acme.atlassian.net', 'APP', '10001', 'APP-1', null, '17', 'hash-17',
    ]);
  });

  it('records a session proposal and keeps the patch scoped to the session', async () => {
    const { db, query } = dbReturning([sessionRow({
      proposed_patch: { summary: 'Better' },
      proposal_id: 'proposal-1',
      proposed_against_jira_revision: '1',
      proposed_against_jira_hash: 'hash-1',
      proposed_rationale: 'Clarifies the intent.',
      proposed_evidence: [],
      proposal_created_at: new Date(),
      status: 'draft_ready',
    })]);
    await createCollaborativeEditSession(db, {
      projectId: 'project-1',
      jiraWorkItemId: 'jira-1',
      stage: 'business_refinement',
      baseJiraRevision: '1',
      baseJiraHash: 'hash-1',
      createdBy: 'human@example.test',
      startIdempotencyKey: 'start-1',
    });
    await saveCollaborativeEditProposal(db, {
      projectId: 'project-1',
      sessionId: 'session-1',
      patch: { summary: 'Better' },
      currentJiraRevision: '2',
      currentJiraHash: 'hash-2',
      proposedAgainstJiraRevision: '1',
      proposedAgainstJiraHash: 'hash-1',
      rationale: 'Clarifies the business intent.',
      evidence: [],
      proposalId: 'proposal-1',
      proposalCreatedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    expect(query.mock.calls[0]?.[0]).toContain("VALUES ($1, $2, $3, 'queued'");
    expect(query.mock.calls[1]?.[0]).toContain("status = 'draft_ready'");
    expect(query.mock.calls[1]?.[0]).toContain("status = 'agent_working' AND proposed_patch IS NULL");
    expect(query.mock.calls[1]?.[1]).toEqual([
      JSON.stringify({ summary: 'Better' }),
      '2',
      'hash-2',
      'proposal-1',
      '1',
      'hash-1',
      'Clarifies the business intent.',
      JSON.stringify([]),
      new Date('2026-01-01T00:00:00.000Z'),
      'project-1',
      'session-1',
    ]);
  });

  it('rejects partially persisted publication ownership instead of fabricating nullable values', () => {
    expect(() => rowToCollaborativeEditSession(sessionRow({ publication_job_id: 'publication-1' })))
      .toThrow(/partially persisted publication/);
    expect(() => rowToCollaborativeEditSession(sessionRow({ last_published_job_id: 'publication-1' })))
      .toThrow(/partially persisted last publication/);
  });

  it('reactivates a failed/dead-lettered publication without changing its job id', async () => {
    const { db, query } = dbReturning([outboxRow({ status: 'pending' })]);
    const retried = await retryOutboxJob(db, {
      projectId: 'project-1',
      jobId: 'outbox-1',
    });
    expect(retried?.id).toBe('outbox-1');
    expect(query.mock.calls[0]?.[0]).toContain("status IN ('failed', 'dead_letter')");
  });

  it('closes a question and inserts its answer atomically', async () => {
    const { db, query } = dbReturning([conversationRow({
      turn_type: 'answer', question_id: 'question-1', answer: 'Admins', prompt: null, job_id: null, payload: {},
    })]);
    await appendConversationQuestion(db, {
      projectId: 'project-1',
      sessionId: 'session-1',
      jobId: 'job-1',
      idempotencyKey: 'question-1',
      prompt: 'Which users?',
      rationale: 'The docs do not decide this.',
      payload: { evidence: [] },
      author: 'agent',
    });
    await answerConversationQuestion(db, {
      projectId: 'project-1',
      sessionId: 'session-1',
      questionId: 'question-1',
      idempotencyKey: 'answer-1',
      payload: {},
      answer: 'Admins',
      author: 'human',
    });
    expect(query.mock.calls[0]?.[0]).toContain('FOR UPDATE');
    expect(query.mock.calls[1]?.[0]).toContain('UPDATE conversation_turns');
    expect(query.mock.calls[1]?.[0]).toContain("answered_at IS NULL");
    expect(query.mock.calls[1]?.[0]).toContain("INSERT INTO conversation_turns");
  });

  it('claims agent jobs with SKIP LOCKED and fences completion', async () => {
    const { db, query } = dbReturning([agentJobRow({ status: 'running', lease_owner: 'runner-1', lease_expires_at: new Date(Date.now() + 60_000), fence_token: 'fence-1' })]);
    await claimAgentJobs(db, {
      projectId: 'project-1',
      ownerId: 'runner-1',
      capabilities: ['business_refinement'],
      limit: 1,
      leaseSeconds: 120,
    });
    await markAgentJobSucceeded(db, {
      projectId: 'project-1',
      jobId: 'job-1',
      lease: { ownerId: 'runner-1', fencingToken: 'fence-1', expiresAt: new Date(Date.now() + 60_000).toISOString() },
      result: {
        kind: 'question',
        question: { prompt: 'Why?', rationale: 'The context is incomplete.', evidence: [] },
      },
    });
    expect(query.mock.calls[0]?.[0]).toContain('FOR UPDATE SKIP LOCKED');
    expect(query.mock.calls[0]?.[0]).toContain('gen_random_uuid()');
    expect(query.mock.calls[1]?.[0]).toContain("status = 'running' AND lease_owner = $4 AND fence_token = $5");
    expect(query.mock.calls[1]?.[0]).toContain('lease_expires_at > now()');
  });

  it('claims and fails outbox jobs with fenced dead-letter transitions', async () => {
    const { db, query } = dbReturning([outboxRow({ status: 'running', lease_owner: 'worker-1', fence_token: 'fence-1' })]);
    await enqueueOutboxJob(db, {
      projectId: 'project-1',
      integrationId: 'integration-1',
      collaborativeEditSessionId: 'session-1',
      kind: 'jira_issue_update',
      payload: {
        jiraIssue: {
          provider: 'jira', siteUrl: 'https://acme.atlassian.net', projectKey: 'APP', issueKey: 'APP-1', issueId: '1',
        },
        patch: { summary: 'Updated' },
      },
      idempotencyKey: 'session-1:publish',
      jiraBaseRevision: '1',
      jiraBaseHash: 'hash-1',
    });
    await claimOutboxJobs(db, {
      projectId: 'project-1',
      workerId: 'worker-1',
      limit: 1,
      leaseSeconds: 120,
    });
    await markOutboxJobFailed(db, {
      projectId: 'project-1',
      jobId: 'outbox-1',
      workerId: 'worker-1',
      fenceToken: 'fence-1',
      error: 'Jira unavailable',
    });
    expect(query.mock.calls[0]?.[0]).toContain('ON CONFLICT (project_id, kind, idempotency_key)');
    expect(query.mock.calls[1]?.[0]).toContain('FOR UPDATE SKIP LOCKED');
    expect(query.mock.calls[2]?.[0]).toContain("CASE WHEN NOT $2::boolean OR attempts >= max_attempts THEN 'dead_letter' ELSE 'failed' END");
    expect(query.mock.calls[2]?.[0]).toContain("status = 'running' AND lease_owner = $6 AND fence_token = $7");
    expect(query.mock.calls[2]?.[0]).toContain('lease_expires_at > now()');
  });

  it('does not treat a stale outbox fence as a successful mutation', async () => {
    const { db, query } = dbReturning([]);
    expect(await markOutboxJobSucceeded(db, {
      projectId: 'project-1',
      jobId: 'outbox-1',
      workerId: 'worker-1',
      fenceToken: 'stale-fence',
      result: { outcome: 'applied' },
      resultJiraRevision: '2',
      resultJiraHash: 'hash-2',
    })).toBeNull();
    expect(await markOutboxJobFailed(db, {
      projectId: 'project-1',
      jobId: 'outbox-1',
      workerId: 'worker-1',
      fenceToken: 'stale-fence',
      error: 'provider unavailable',
    })).toBeNull();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it('dead-letters non-retryable outbox failures without scheduling them again', async () => {
    const { db, query } = dbReturning([outboxRow({ status: 'dead_letter' })]);
    await markOutboxJobFailed(db, {
      projectId: 'project-1',
      jobId: 'outbox-1',
      workerId: 'worker-1',
      fenceToken: 'fence-1',
      error: 'Jira revision conflict',
      retryable: false,
    });
    expect(query.mock.calls[0]?.[0]).toContain("CASE WHEN NOT $2::boolean OR attempts >= max_attempts THEN 'dead_letter'");
    expect(query.mock.calls[0]?.[1]).toEqual([
      'Jira revision conflict', false, '5 minutes', 'project-1', 'outbox-1', 'worker-1', 'fence-1',
    ]);
  });

  it('keeps runner capabilities and repository mappings project-scoped', async () => {
    const runner = dbReturning([runnerRow()]);
    await registerRunner(runner.db, {
      projectId: 'project-1',
      runnerKey: 'runner-1',
      name: 'Local runner',
      capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement', 'technical_resolution'] }],
    });
    const repository = dbReturning([repositoryRow()]);
    await upsertProjectRepository(repository.db, {
      projectId: 'project-1',
      integrationId: 'github-integration',
      externalId: 'R_123',
      owner: 'acme',
      name: 'app',
      fullName: 'acme/app',
      mappingKey: 'app',
    });
    expect(runner.query.mock.calls[0]?.[0]).toContain('ON CONFLICT (project_id, runner_key)');
    expect(repository.query.mock.calls[0]?.[0]).toContain('ON CONFLICT (project_id, provider, external_id)');
    expect(repository.query.mock.calls[0]?.[0]).not.toContain('local_path');
  });

  it('resolves one API-key runner without a lossy LIMIT and rejects ambiguous rows', async () => {
    const single = dbReturning([runnerRow({ api_key_id: 'api-key-1' })]);
    const resolved = await getRunnerRegistrationByApiKey(single.db, {
      projectId: 'project-1',
      apiKeyId: 'api-key-1',
    });
    expect(resolved?.id).toBe('runner-1');
    expect(single.query.mock.calls[0]?.[0]).not.toMatch(/limit\s+1/i);
    expect(single.query.mock.calls[0]?.[1]).toEqual(['project-1', 'api-key-1']);

    const ambiguous = dbReturning([
      runnerRow({ id: 'runner-1', api_key_id: 'api-key-1' }),
      runnerRow({ id: 'runner-2', api_key_id: 'api-key-1' }),
    ]);
    await expect(getRunnerRegistrationByApiKey(ambiguous.db, {
      projectId: 'project-1',
      apiKeyId: 'api-key-1',
    })).rejects.toThrow('Multiple active runner registrations');
  });

  it('rejects malformed persisted JSON instead of silently widening it', () => {
    expect(() => rowToOutboxJob(outboxRow({ payload: ['not-an-object'] })))
      .toThrow('Invalid outbox payload persisted in PostgreSQL');
  });
});

function jiraRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'jira-1', project_id: 'project-1', integration_id: 'integration-1', provider: 'jira',
    site_url: 'https://acme.atlassian.net', project_key: 'APP',
    external_id: '10001', external_key: 'APP-1', browse_url: null, revision: '1', revision_hash: 'hash-1',
    last_seen_at: new Date(), created_at: new Date(), updated_at: new Date(), ...overrides,
  } as never;
}

function sessionRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'session-1', project_id: 'project-1', jira_work_item_id: 'jira-1', stage: 'business_refinement',
    status: 'queued', base_jira_revision: '1', base_jira_hash: 'hash-1', current_jira_revision: '1',
    current_jira_hash: 'hash-1', proposed_patch: null, proposal_id: null,
    proposed_against_jira_revision: null, proposed_against_jira_hash: null,
    proposed_rationale: null, proposed_evidence: [], proposal_created_at: null,
    start_idempotency_key: 'start-1', active_question_id: null, publication_job_id: null,
    publication_idempotency_key: null, publication_expected_revision: null, publication_expected_hash: null,
    publication_requested_at: null, last_published_job_id: null, last_published_proposal_id: null,
    last_published_idempotency_key: null, last_published_expected_revision: null,
    last_published_expected_hash: null, last_published_requested_at: null, last_publish_error: null,
    created_by: 'human', version: 0,
    created_at: new Date(), updated_at: new Date(), ...overrides,
  } as never;
}

function conversationRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'question-1', session_id: 'session-1', project_id: 'project-1', sequence_no: 1, turn_type: 'question',
    question_id: null, job_id: 'job-1', idempotency_key: 'question-1', prompt: 'Which users?', rationale: null,
    answer: null, payload: { evidence: [] }, author: 'agent', answered_at: null,
    created_at: new Date(), ...overrides,
  } as never;
}

function agentJobRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'job-1', project_id: 'project-1', collaborative_edit_session_id: 'session-1', execution_session_id: null,
    stage: 'business_refinement', capability: 'business_refinement', idempotency_key: 'job-1', payload: { primitive: 'collaborative_edit', sessionId: 'session-1', stage: 'business_refinement' }, result: null, status: 'queued', attempts: 1, max_attempts: 10,
    available_at: new Date(), lease_owner: null, lease_expires_at: null, fence_token: null, last_error: null,
    completed_at: null, created_at: new Date(), updated_at: new Date(), ...overrides,
  } as never;
}

function outboxRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'outbox-1', project_id: 'project-1', integration_id: 'integration-1', collaborative_edit_session_id: 'session-1', execution_session_id: null,
    kind: 'jira_issue_update', payload: {}, result: null, result_jira_revision: null, result_jira_hash: null, idempotency_key: 'key-1', jira_base_revision: '1', jira_base_hash: 'hash-1', status: 'pending',
    attempts: 1, max_attempts: 10, available_at: new Date(), lease_owner: null, lease_expires_at: null,
    fence_token: null, last_error: null, dead_lettered_at: null, completed_at: null, created_at: new Date(),
    updated_at: new Date(), ...overrides,
  } as never;
}

function runnerRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'runner-1', project_id: 'project-1', api_key_id: null, runner_key: 'runner-1', name: 'Local runner',
    runner_version: '1', protocol_version: 'product-reset/1', capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement'] }], status: 'active', metadata: {}, last_seen_at: new Date(),
    created_at: new Date(), updated_at: new Date(), ...overrides,
  } as never;
}

function repositoryRow() {
  return {
    id: 'repository-1', project_id: 'project-1', integration_id: 'github-integration', provider: 'github',
    external_id: 'R_123', owner: 'acme', name: 'app', full_name: 'acme/app', web_url: 'https://github.com/acme/app', mapping_key: 'app', default_branch: 'main', enabled: true,
    metadata: {}, created_at: new Date(), updated_at: new Date(),
  } as never;
}
