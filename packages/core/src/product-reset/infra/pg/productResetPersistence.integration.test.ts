import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '../../../db.js';
import { migrate } from '../../../migrate.js';
import { shouldSkipIntegrationTests } from '../../../integrationTestGuard.js';
import {
  appendConversationQuestion,
  answerConversationQuestion,
  getOpenConversationQuestion,
} from './conversationTurns.js';
import {
  completeCollaborativeEditSession,
  createCollaborativeEditSession,
  recordCollaborativeEditPublication,
  saveCollaborativeEditProposal,
  transitionCollaborativeEditSession,
} from './collaborativeEditSessions.js';
import { createExecutionSession } from './executionSessions.js';
import {
  claimExecutionJob,
  completeExecutionJob,
  createExecution,
  getExecution,
} from './productResetPersistence.js';
import {
  claimAgentJobs,
  enqueueAgentJob,
  heartbeatAgentJob,
  markAgentJobFailed,
  markAgentJobSucceeded,
} from './agentJobs.js';
import { claimOutboxJobs, enqueueOutboxJob, markOutboxJobFailed, markOutboxJobSucceeded } from './outboxJobs.js';
import { upsertJiraWorkItem } from './jiraWorkItems.js';
import { upsertProjectRepository } from './projectRepositories.js';
import { getRunnerRegistrationByApiKey, registerRunner } from './runnerRegistrations.js';
import {
  createRunnerPairing,
  exchangeRunnerPairing,
  hashRunnerPairingCode,
} from './runnerPairings.js';
import type pg from 'pg';

const DB_URL = process.env['DATABASE_URL'];

describe.skipIf(shouldSkipIntegrationTests())('product-reset PostgreSQL persistence', () => {
  let pool: pg.Pool;
  let projectId: string;
  let integrationId: string;
  let githubIntegrationId: string;
  let otherProjectId: string;
  let otherIntegrationId: string;
  let otherGithubIntegrationId: string;

  beforeAll(async () => {
    if (!DB_URL) throw new Error('DATABASE_URL is required when integration tests are enabled');
    await migrate(DB_URL);
    pool = createPool(DB_URL);
    const organization = await pool.query<{ id: string }>(
      `SELECT id FROM organizations WHERE slug = 'default' LIMIT 1`,
    );
    const organizationId = organization.rows[0]!.id;
    const project = await pool.query<{ id: string }>(
      `INSERT INTO projects (organization_id, name, slug)
       VALUES ($1, $2, $3) RETURNING id`,
      [organizationId, `reset-test-${Date.now()}`, `reset-test-${Date.now()}-${Math.random().toString(16).slice(2)}`],
    );
    projectId = project.rows[0]!.id;
    const integration = await pool.query<{ id: string }>(
      `INSERT INTO project_integrations (project_id, provider, name)
       VALUES ($1, 'jira', 'reset-test-jira') RETURNING id`,
      [projectId],
    );
    integrationId = integration.rows[0]!.id;
    const githubIntegration = await pool.query<{ id: string }>(
      `INSERT INTO project_integrations (project_id, provider, name)
       VALUES ($1, 'github', 'reset-test-github') RETURNING id`,
      [projectId],
    );
    githubIntegrationId = githubIntegration.rows[0]!.id;

    const otherProject = await pool.query<{ id: string }>(
      `INSERT INTO projects (organization_id, name, slug)
       VALUES ($1, $2, $3) RETURNING id`,
      [organizationId, `reset-other-${Date.now()}`, `reset-other-${Date.now()}-${Math.random().toString(16).slice(2)}`],
    );
    otherProjectId = otherProject.rows[0]!.id;
    const otherIntegration = await pool.query<{ id: string }>(
      `INSERT INTO project_integrations (project_id, provider, name)
       VALUES ($1, 'jira', 'reset-other-jira') RETURNING id`,
      [otherProjectId],
    );
    otherIntegrationId = otherIntegration.rows[0]!.id;
    const otherGithubIntegration = await pool.query<{ id: string }>(
      `INSERT INTO project_integrations (project_id, provider, name)
       VALUES ($1, 'github', 'reset-other-github') RETURNING id`,
      [otherProjectId],
    );
    otherGithubIntegrationId = otherGithubIntegration.rows[0]!.id;
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query('DELETE FROM runner_pairings WHERE project_id = ANY($1::uuid[])', [[projectId, otherProjectId]]);
    await pool.query('DELETE FROM runner_registrations WHERE project_id = ANY($1::uuid[])', [[projectId, otherProjectId]]);
    await pool.query('DELETE FROM api_keys WHERE project_id = ANY($1::uuid[])', [[projectId, otherProjectId]]);
    await pool.query('DELETE FROM projects WHERE id = ANY($1::uuid[])', [[projectId, otherProjectId]]);
    await pool.end();
  });

  it('persists a collaborative flow, closes one question, and fences job/outbox effects', async () => {
    const jira = await upsertJiraWorkItem(pool, {
      projectId,
      integrationId,
      siteUrl: 'https://acme.atlassian.net',
      projectKey: 'APP',
      externalId: `issue-${Date.now()}`,
      externalKey: `APP-${Date.now()}`,
      revision: '7',
      revisionHash: 'sha256:issue-7',
    });
    const session = await createCollaborativeEditSession(pool, {
      projectId,
      jiraWorkItemId: jira.id,
      stage: 'business_refinement',
      baseJiraRevision: '7',
      baseJiraHash: 'sha256:issue-7',
      createdBy: 'integration-test',
      startIdempotencyKey: `start-${Date.now()}`,
    });
    const jobIdempotencyKey = `job-${Date.now()}`;
    const job = await enqueueAgentJob(pool, {
      projectId,
      collaborativeEditSessionId: session.id,
      stage: 'business_refinement',
      idempotencyKey: jobIdempotencyKey,
    });
    const runner = await registerRunner(pool, {
      projectId,
      runnerKey: `runner-${Date.now()}`,
      name: 'Integration runner',
      runnerVersion: '1.0.0',
      protocolVersion: 'product-reset/1',
      capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement'] }],
    });
    expect(runner.status).toBe('active');
    const duplicateJob = await enqueueAgentJob(pool, {
      projectId,
      collaborativeEditSessionId: session.id,
      stage: 'business_refinement',
      idempotencyKey: jobIdempotencyKey,
    });
    expect(duplicateJob.id).toBe(job.id);
    await expect(enqueueAgentJob(pool, {
      projectId,
      collaborativeEditSessionId: session.id,
      stage: 'implementation',
      idempotencyKey: `invalid-stage-${Date.now()}`,
    })).rejects.toThrow('exactly one subject');
    const claimed = (await claimAgentJobs(pool, {
      projectId,
      ownerId: 'runner-integration',
      limit: 1,
      leaseSeconds: 60,
    })).find(item => item.job.id === job.id);
    expect(claimed?.job.status).toBe('running');
    expect(claimed?.lease.fencingToken).toBeTruthy();
    await expect(claimAgentJobs(pool, {
      projectId,
      ownerId: 'runner-empty-scope',
      capabilities: [],
      limit: 1,
      leaseSeconds: 60,
    })).rejects.toThrow('at least one capability');
    const heartbeatedLease = await heartbeatAgentJob(pool, {
      projectId,
      jobId: job.id,
      lease: claimed!.lease,
      extendBySeconds: 120,
    });
    expect(heartbeatedLease?.fencingToken).toBe(claimed!.lease.fencingToken);
    await pool.query(
      `UPDATE agent_jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1`,
      [job.id],
    );
    expect(await heartbeatAgentJob(pool, {
      projectId,
      jobId: job.id,
      lease: heartbeatedLease!,
      extendBySeconds: 120,
    })).toBeNull();
    expect(await markAgentJobSucceeded(pool, {
      projectId,
      jobId: job.id,
      lease: heartbeatedLease!,
      result: {
        kind: 'question',
        question: { prompt: 'Expired?', rationale: 'The lease is expired.', evidence: [] },
      },
    })).toBeNull();
    expect(await markAgentJobFailed(pool, {
      projectId,
      jobId: job.id,
      lease: heartbeatedLease!,
      error: 'expired lease',
      retryable: true,
    })).toBeNull();
    const reclaimed = (await claimAgentJobs(pool, {
      projectId,
      ownerId: 'runner-reclaim',
      limit: 1,
      leaseSeconds: 60,
    })).find(item => item.job.id === job.id);
    expect(reclaimed?.lease.fencingToken).not.toBe(heartbeatedLease?.fencingToken);

    const staleCompletion = await markAgentJobSucceeded(pool, {
      projectId,
      jobId: job.id,
      lease: {
        ownerId: 'runner-integration',
        fencingToken: '00000000-0000-0000-0000-000000000000',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
      result: {
        kind: 'question',
        question: { prompt: 'Which users?', rationale: 'The context is incomplete.', evidence: [] },
      },
    });
    expect(staleCompletion).toBeNull();
    const completed = await markAgentJobSucceeded(pool, {
      projectId,
      jobId: job.id,
      lease: reclaimed!.lease,
      result: {
        kind: 'question',
        question: { prompt: 'Which users?', rationale: 'The context is incomplete.', evidence: [] },
      },
    });
    expect(completed?.status).toBe('succeeded');

    const fencedJob = await enqueueAgentJob(pool, {
      projectId,
      collaborativeEditSessionId: session.id,
      stage: 'business_refinement',
      idempotencyKey: `fenced-job-${Date.now()}`,
      maxAttempts: 2,
    });
    const firstJobClaim = (await claimAgentJobs(pool, {
      projectId,
      ownerId: 'runner-fence-a',
      limit: 1,
      leaseSeconds: 60,
    })).find(item => item.job.id === fencedJob.id);
    await pool.query(
      `UPDATE agent_jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1`,
      [fencedJob.id],
    );
    const secondJobClaim = (await claimAgentJobs(pool, {
      projectId,
      ownerId: 'runner-fence-b',
      limit: 1,
      leaseSeconds: 60,
    })).find(item => item.job.id === fencedJob.id);
    expect(secondJobClaim?.lease.fencingToken).toBeTruthy();
    expect(secondJobClaim?.lease.fencingToken).not.toBe(firstJobClaim?.lease.fencingToken);
    expect(await markAgentJobSucceeded(pool, {
      projectId,
      jobId: fencedJob.id,
      lease: firstJobClaim!.lease,
      result: {
        kind: 'question',
        question: { prompt: 'Why?', rationale: 'The context is incomplete.', evidence: [] },
      },
    })).toBeNull();
    expect((await markAgentJobSucceeded(pool, {
      projectId,
      jobId: fencedJob.id,
      lease: secondJobClaim!.lease,
      result: {
        kind: 'question',
        question: { prompt: 'Why?', rationale: 'The context is incomplete.', evidence: [] },
      },
    }))?.status).toBe('succeeded');

    const terminalJob = await enqueueAgentJob(pool, {
      projectId,
      collaborativeEditSessionId: session.id,
      stage: 'business_refinement',
      idempotencyKey: `terminal-job-${Date.now()}`,
      maxAttempts: 3,
    });
    const terminalClaim = (await claimAgentJobs(pool, {
      projectId,
      ownerId: 'runner-terminal',
      limit: 1,
      leaseSeconds: 60,
    })).find(item => item.job.id === terminalJob.id);
    const terminalFailure = await markAgentJobFailed(pool, {
      projectId,
      jobId: terminalJob.id,
      lease: terminalClaim!.lease,
      error: 'non-retryable',
      retryable: false,
    });
    expect(terminalFailure?.status).toBe('cancelled');
    const terminalRow = await pool.query<{ attempts: number; max_attempts: number; completed_at: Date | null }>(
      `SELECT attempts, max_attempts, completed_at FROM agent_jobs WHERE id = $1`,
      [terminalJob.id],
    );
    expect(terminalRow.rows[0]?.attempts).toBe(1);
    expect(terminalRow.rows[0]?.completed_at).not.toBeNull();
    expect((await claimAgentJobs(pool, {
      projectId,
      ownerId: 'runner-terminal-retry',
      limit: 1,
      leaseSeconds: 60,
    })).some(item => item.job.id === terminalJob.id)).toBe(false);

    const question = await appendConversationQuestion(pool, {
      projectId,
      sessionId: session.id,
      jobId: job.id,
      idempotencyKey: `question-${Date.now()}`,
      prompt: 'Which users?',
      rationale: 'The docs do not decide this.',
      payload: { evidence: [] },
      author: 'agent',
    });
    expect((await getOpenConversationQuestion(pool, { projectId, sessionId: session.id }))?.id).toBe(question.id);
    await expect(appendConversationQuestion(pool, {
      projectId,
      sessionId: session.id,
      jobId: job.id,
      idempotencyKey: `question-duplicate-${Date.now()}`,
      prompt: 'A second question must be rejected.',
      rationale: 'The first question remains open.',
      payload: { evidence: [] },
      author: 'agent',
    })).rejects.toMatchObject({ code: '23505' });
    const answer = await answerConversationQuestion(pool, {
      projectId,
      sessionId: session.id,
      questionId: question.id,
      idempotencyKey: `answer-${Date.now()}`,
      answer: 'Admins',
      payload: {},
      author: 'human',
    });
    expect(answer?.kind).toBe('answer');
    expect(answer?.kind === 'answer' ? answer.questionId : null).toBe(question.id);
    expect(await getOpenConversationQuestion(pool, { projectId, sessionId: session.id })).toBeNull();
    expect((await transitionCollaborativeEditSession(pool, {
      projectId,
      sessionId: session.id,
      toStatus: 'agent_working',
      expectedStatus: 'queued',
    }))?.status).toBe('agent_working');
    const proposal = await saveCollaborativeEditProposal(pool, {
      projectId,
      sessionId: session.id,
      patch: { summary: 'Updated' },
      currentJiraRevision: '7',
      currentJiraHash: 'sha256:issue-7',
      proposedAgainstJiraRevision: '7',
      proposedAgainstJiraHash: 'sha256:issue-7',
      rationale: 'The updated wording makes the request actionable.',
      evidence: [],
      proposalId: `proposal-${Date.now()}`,
      proposalCreatedAt: new Date(),
    });
    expect(proposal?.proposalId).toBeTruthy();
    await expect(pool.query(
      `UPDATE collaborative_edit_sessions
       SET proposal_id = NULL
       WHERE project_id = $1 AND id = $2`,
      [projectId, session.id],
    )).rejects.toMatchObject({ code: '23514' });

    const execution = await createExecutionSession(pool, {
      projectId,
      jiraWorkItemId: jira.id,
      stage: 'implementation',
      baseJiraRevision: '7',
      baseJiraHash: 'sha256:issue-7',
      createdBy: 'integration-test',
      startIdempotencyKey: `execution-${Date.now()}`,
    });
    const duplicateExecution = await createExecutionSession(pool, {
      projectId,
      jiraWorkItemId: jira.id,
      stage: 'implementation',
      baseJiraRevision: 'stale-ignored',
      baseJiraHash: 'stale-ignored',
      createdBy: 'different-caller',
      startIdempotencyKey: execution.startIdempotencyKey,
    });
    expect(duplicateExecution.id).toBe(execution.id);
    const executionJob = await enqueueAgentJob(pool, {
      projectId,
      executionSessionId: execution.id,
      stage: 'implementation',
      idempotencyKey: `execution-job-${Date.now()}`,
    });
    const executionClaim = (await claimAgentJobs(pool, {
      projectId,
      ownerId: 'runner-execution-integration',
      limit: 1,
      leaseSeconds: 60,
    })).find(item => item.job.id === executionJob.id);
    expect(executionClaim?.job.payload).toEqual({
      primitive: 'execution', sessionId: execution.id, stage: 'implementation',
    });
    expect(executionClaim?.lease.fencingToken).toBeTruthy();

    const outbox = await enqueueOutboxJob(pool, {
      projectId,
      integrationId,
      collaborativeEditSessionId: session.id,
      kind: 'jira_issue_update',
      payload: {
        jiraIssue: { provider: 'jira', siteUrl: 'https://acme.atlassian.net', projectKey: jira.projectKey, issueKey: jira.externalKey, issueId: jira.externalId },
        patch: { summary: 'Updated' },
      },
      idempotencyKey: `publish-${Date.now()}`,
      jiraBaseRevision: '7',
      jiraBaseHash: 'sha256:issue-7',
      maxAttempts: 1,
    });
    const duplicateOutbox = await enqueueOutboxJob(pool, {
      projectId,
      integrationId,
      collaborativeEditSessionId: session.id,
      kind: 'jira_issue_update',
      payload: {
        jiraIssue: { provider: 'jira', siteUrl: 'https://acme.atlassian.net', projectKey: jira.projectKey, issueKey: jira.externalKey, issueId: jira.externalId },
        patch: { summary: 'Ignored duplicate' },
      },
      idempotencyKey: outbox.idempotencyKey,
      jiraBaseRevision: '7',
      jiraBaseHash: 'sha256:issue-7',
    });
    expect(duplicateOutbox.id).toBe(outbox.id);
    const outboxClaim = (await claimOutboxJobs(pool, {
      projectId,
      workerId: 'outbox-integration',
      limit: 1,
      leaseSeconds: 60,
    })).find(item => item.id === outbox.id);
    expect(outboxClaim?.status).toBe('running');
    const failed = await markOutboxJobFailed(pool, {
      projectId,
      jobId: outbox.id,
      workerId: 'outbox-integration',
      fenceToken: outboxClaim!.fenceToken!,
      error: 'simulated Jira failure',
    });
    expect(failed?.status).toBe('dead_letter');
    expect(await markOutboxJobSucceeded(pool, {
      projectId,
      jobId: outbox.id,
      workerId: 'outbox-integration',
      fenceToken: outboxClaim!.fenceToken!,
    })).toBeNull();

    const successfulUpdate = await enqueueOutboxJob(pool, {
      projectId,
      integrationId,
      collaborativeEditSessionId: session.id,
      kind: 'jira_issue_update',
      payload: {
        jiraIssue: { provider: 'jira', siteUrl: 'https://acme.atlassian.net', projectKey: jira.projectKey, issueKey: jira.externalKey, issueId: jira.externalId },
        patch: { summary: 'Published' },
      },
      idempotencyKey: `publish-success-${Date.now()}`,
      jiraBaseRevision: '7',
      jiraBaseHash: 'sha256:issue-7',
    });
    const successfulUpdateClaim = (await claimOutboxJobs(pool, {
      projectId,
      kind: 'jira_issue_update',
      workerId: 'outbox-success',
      limit: 1,
      leaseSeconds: 60,
    })).find(item => item.id === successfulUpdate.id);
    expect(await markOutboxJobSucceeded(pool, {
      projectId,
      jobId: successfulUpdate.id,
      workerId: 'outbox-success',
      fenceToken: successfulUpdateClaim!.fenceToken!,
      result: { jiraIssue: jira.externalKey, status: 'updated' },
    })).toBeNull();
    const publishedUpdate = await markOutboxJobSucceeded(pool, {
      projectId,
      jobId: successfulUpdate.id,
      workerId: 'outbox-success',
      fenceToken: successfulUpdateClaim!.fenceToken!,
      result: { jiraIssue: jira.externalKey, status: 'updated' },
      resultJiraRevision: '8',
      resultJiraHash: 'sha256:issue-8',
    });
    expect(publishedUpdate?.resultJiraRevision).toBe('8');
    expect(publishedUpdate?.resultJiraHash).toBe('sha256:issue-8');

    const expiredOutbox = await enqueueOutboxJob(pool, {
      projectId,
      kind: 'expired-fence-test',
      payload: { test: true },
      idempotencyKey: `expired-outbox-${Date.now()}`,
    });
    const expiredOutboxClaim = (await claimOutboxJobs(pool, {
      projectId,
      kind: 'expired-fence-test',
      workerId: 'outbox-expired-a',
      limit: 1,
      leaseSeconds: 60,
    })).find(item => item.id === expiredOutbox.id);
    await pool.query(
      `UPDATE outbox_jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1`,
      [expiredOutbox.id],
    );
    expect(await markOutboxJobSucceeded(pool, {
      projectId,
      jobId: expiredOutbox.id,
      workerId: 'outbox-expired-a',
      fenceToken: expiredOutboxClaim!.fenceToken!,
      result: { stale: true },
    })).toBeNull();
    expect(await markOutboxJobFailed(pool, {
      projectId,
      jobId: expiredOutbox.id,
      workerId: 'outbox-expired-a',
      fenceToken: expiredOutboxClaim!.fenceToken!,
      error: 'stale lease',
    })).toBeNull();
    const reclaimedOutbox = (await claimOutboxJobs(pool, {
      projectId,
      kind: 'expired-fence-test',
      workerId: 'outbox-expired-b',
      limit: 1,
      leaseSeconds: 60,
    })).find(item => item.id === expiredOutbox.id);
    expect(reclaimedOutbox?.fenceToken).not.toBe(expiredOutboxClaim?.fenceToken);
    expect((await markOutboxJobSucceeded(pool, {
      projectId,
      jobId: expiredOutbox.id,
      workerId: 'outbox-expired-b',
      fenceToken: reclaimedOutbox!.fenceToken!,
      result: { recovered: true },
    }))?.status).toBe('succeeded');

    const workspaceLink = await enqueueOutboxJob(pool, {
      projectId,
      integrationId,
      collaborativeEditSessionId: session.id,
      kind: 'jira_workspace_link',
      payload: {
        jiraIssue: {
          provider: 'jira',
          siteUrl: 'https://acme.atlassian.net',
          projectKey: jira.projectKey,
          issueKey: jira.externalKey,
          issueId: jira.externalId,
        },
        workspaceUrl: 'https://agentboard.test/workspaces/session-1',
      },
      idempotencyKey: `workspace-link-${Date.now()}`,
    });
    expect(workspaceLink.integrationId).toBe(integrationId);
    expect(workspaceLink.collaborativeEditSessionId).toBe(session.id);
    expect(workspaceLink.executionSessionId).toBeNull();
    await expect(enqueueOutboxJob(pool, {
      projectId,
      kind: 'jira_workspace_link',
      payload: {
        jiraIssue: {
          provider: 'jira',
          siteUrl: 'https://acme.atlassian.net',
          projectKey: jira.projectKey,
          issueKey: jira.externalKey,
          issueId: jira.externalId,
        },
        workspaceUrl: 'https://agentboard.test/workspaces/session-1',
      },
      idempotencyKey: `workspace-link-invalid-${Date.now()}`,
    })).rejects.toThrow('integrationId and collaborativeEditSessionId');

    const publication = await recordCollaborativeEditPublication(pool, {
      projectId,
      sessionId: session.id,
      publicationJobId: successfulUpdate.id,
      idempotencyKey: `publication-${Date.now()}`,
      expectedRevision: '7',
      expectedHash: 'sha256:issue-7',
      requestedAt: new Date(),
    });
    expect(publication?.status).toBe('publishing');
    const completedSession = await completeCollaborativeEditSession(pool, {
      projectId,
      sessionId: session.id,
      currentJiraRevision: '8',
      currentJiraHash: 'sha256:issue-8',
      publicationJobId: successfulUpdate.id,
    });
    expect(completedSession?.status).toBe('completed');
    expect(completedSession?.proposalId).toBeNull();
    expect(completedSession?.proposedPatch).toBeNull();
    expect(completedSession?.proposedEvidence).toEqual([]);
    expect(completedSession?.lastPublishedApproval?.proposalId).toBe(proposal?.proposalId);
    expect(completedSession?.lastPublishedApproval?.publication.jobId).toBe(successfulUpdate.id);

    const fencedOutbox = await enqueueOutboxJob(pool, {
      projectId,
      kind: 'runner_event',
      payload: { event: 'fence-test' },
      idempotencyKey: `fenced-outbox-${Date.now()}`,
      maxAttempts: 2,
    });
    const firstOutboxClaim = (await claimOutboxJobs(pool, {
      projectId,
      kind: 'runner_event',
      workerId: 'outbox-fence-a',
      limit: 1,
      leaseSeconds: 60,
    })).find(item => item.id === fencedOutbox.id);
    await pool.query(
      `UPDATE outbox_jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1`,
      [fencedOutbox.id],
    );
    const secondOutboxClaim = (await claimOutboxJobs(pool, {
      projectId,
      kind: 'runner_event',
      workerId: 'outbox-fence-b',
      limit: 1,
      leaseSeconds: 60,
    })).find(item => item.id === fencedOutbox.id);
    expect(secondOutboxClaim?.fenceToken).toBeTruthy();
    expect(secondOutboxClaim?.fenceToken).not.toBe(firstOutboxClaim?.fenceToken);
    expect(await markOutboxJobSucceeded(pool, {
      projectId,
      jobId: fencedOutbox.id,
      workerId: 'outbox-fence-a',
      fenceToken: firstOutboxClaim!.fenceToken!,
    })).toBeNull();
    expect((await markOutboxJobSucceeded(pool, {
      projectId,
      jobId: fencedOutbox.id,
      workerId: 'outbox-fence-b',
      fenceToken: secondOutboxClaim!.fenceToken!,
    }))?.status).toBe('succeeded');
    await expect(pool.query(
      `INSERT INTO outbox_jobs (project_id, kind, payload, idempotency_key)
       VALUES ($1, 'jira_issue_update', '{}'::jsonb, 'invalid-jira-update')`,
      [projectId],
    )).rejects.toMatchObject({ code: '23514' });
  });

  it('rejects cross-project integration references and keeps repository mappings path-free', async () => {
    await expect(upsertJiraWorkItem(pool, {
      projectId,
      integrationId: otherIntegrationId,
      siteUrl: 'https://acme.atlassian.net',
      projectKey: 'APP',
      externalId: `cross-${Date.now()}`,
      externalKey: `APP-${Date.now()}`,
      revision: '1',
      revisionHash: 'hash',
    })).rejects.toMatchObject({ code: '23503' });

    await expect(enqueueOutboxJob(pool, {
      projectId,
      integrationId: otherIntegrationId,
      kind: 'integration_probe',
      payload: { probe: true },
      idempotencyKey: `cross-project-outbox-${Date.now()}`,
    })).rejects.toMatchObject({ code: '23503' });

    const repository = await upsertProjectRepository(pool, {
      projectId,
      integrationId: githubIntegrationId,
      externalId: `repo-${Date.now()}`,
      owner: 'acme',
      name: 'payments',
      fullName: 'acme/payments',
      mappingKey: `payments-${Date.now()}`,
      webUrl: 'https://github.com/acme/payments',
    });
    expect(repository.mappingKey).not.toContain('/');
    await expect(upsertProjectRepository(pool, {
      projectId,
      integrationId: otherGithubIntegrationId,
      externalId: `repo-cross-${Date.now()}`,
      owner: 'acme',
      name: 'other',
      fullName: 'acme/other',
      mappingKey: `other-${Date.now()}`,
    })).rejects.toMatchObject({ code: '23503' });

    const localJira = await upsertJiraWorkItem(pool, {
      projectId,
      integrationId,
      siteUrl: 'https://acme.atlassian.net',
      projectKey: 'APP',
      externalId: `local-cross-check-${Date.now()}`,
      externalKey: `APP-CROSS-${Date.now()}`,
      revision: '1',
      revisionHash: 'local-hash',
    });
    const localSession = await createCollaborativeEditSession(pool, {
      projectId,
      jiraWorkItemId: localJira.id,
      stage: 'business_refinement',
      baseJiraRevision: '1',
      baseJiraHash: 'local-hash',
      createdBy: 'integration-test',
      startIdempotencyKey: `local-session-${Date.now()}`,
    });
    const localJob = await enqueueAgentJob(pool, {
      projectId,
      collaborativeEditSessionId: localSession.id,
      stage: 'business_refinement',
      idempotencyKey: `local-job-${Date.now()}`,
    });
    const localQuestion = await appendConversationQuestion(pool, {
      projectId,
      sessionId: localSession.id,
      jobId: localJob.id,
      idempotencyKey: `local-question-${Date.now()}`,
      prompt: 'Which scope?',
      rationale: 'This fixture exists to verify project-scoped references.',
      payload: { evidence: [] },
      author: 'agent',
    });

    await expect(enqueueAgentJob(pool, {
      projectId: otherProjectId,
      collaborativeEditSessionId: localSession.id,
      stage: 'business_refinement',
      idempotencyKey: `cross-project-job-${Date.now()}`,
    })).rejects.toMatchObject({ code: '23503' });
    await expect(enqueueOutboxJob(pool, {
      projectId: otherProjectId,
      collaborativeEditSessionId: localSession.id,
      kind: 'session_probe',
      payload: { probe: true },
      idempotencyKey: `cross-project-session-outbox-${Date.now()}`,
    })).rejects.toMatchObject({ code: '23503' });
    const scopedKey = await pool.query<{ id: string }>(
      `INSERT INTO api_keys (name, token_hash, role, project_id)
       VALUES ('reset-test-runner-key', $1, 'worker', $2) RETURNING id`,
      [`hash-${Date.now()}-${Math.random().toString(16).slice(2)}`, projectId],
    );
    await expect(registerRunner(pool, {
      projectId: otherProjectId,
      apiKeyId: scopedKey.rows[0]!.id,
      runnerKey: `cross-project-runner-${Date.now()}`,
      name: 'Cross-project runner',
      capabilities: [{ kind: 'execution', stages: ['implementation'] }],
    })).rejects.toMatchObject({ code: '23503' });
    const otherJira = await upsertJiraWorkItem(pool, {
      projectId: otherProjectId,
      integrationId: otherIntegrationId,
      siteUrl: 'https://other.atlassian.net',
      projectKey: 'OTHER',
      externalId: `other-issue-${Date.now()}`,
      externalKey: `OTHER-${Date.now()}`,
      revision: '1',
      revisionHash: 'other-hash',
    });
    const otherSession = await createCollaborativeEditSession(pool, {
      projectId: otherProjectId,
      jiraWorkItemId: otherJira.id,
      stage: 'business_refinement',
      baseJiraRevision: '1',
      baseJiraHash: 'other-hash',
      createdBy: 'integration-test',
      startIdempotencyKey: `other-session-${Date.now()}`,
    });
    await expect(pool.query(
      `UPDATE collaborative_edit_sessions
       SET active_question_id = $1
       WHERE project_id = $2 AND id = $3`,
      [localQuestion.id, otherProjectId, otherSession.id],
    )).rejects.toMatchObject({ code: '23503' });
  });

  it('consumes runner pairings once and records the project-scoped runner', async () => {
    const codeHash = hashRunnerPairingCode(`pairing-${Date.now()}-one`);
    const pairing = await createRunnerPairing(pool, {
      projectId,
      codeHash,
      expiresAt: new Date(Date.now() + 60_000),
      createdBy: 'admin@example.test',
      name: 'Customer runner',
    });
    const exchangeInput = {
      codeHash,
      runnerKey: `paired-runner-${Date.now()}`,
      name: 'Paired runner',
      runnerVersion: '1.2.3',
      protocolVersion: 'product-reset/1',
      capabilities: [{ kind: 'execution' as const, stages: ['implementation' as const] }],
    };
    const exchanged = await exchangeRunnerPairing(pool, exchangeInput);
    expect(exchanged.runner.projectId).toBe(projectId);
    expect(exchanged.runner.apiKeyId).toBeTruthy();
    expect(exchanged.runnerToken).toMatch(/^ab_runner_/);
    const consumed = await pool.query<{ consumed_by_runner_id: string | null }>(
      `SELECT consumed_by_runner_id FROM runner_pairings WHERE id = $1`,
      [pairing.id],
    );
    expect(consumed.rows[0]?.consumed_by_runner_id).toBe(exchanged.runner.id);
    const rotationHash = hashRunnerPairingCode(`pairing-${Date.now()}-rotation`);
    await createRunnerPairing(pool, {
      projectId,
      codeHash: rotationHash,
      expiresAt: new Date(Date.now() + 60_000),
      createdBy: 'admin@example.test',
      name: 'Runner rotation',
    });
    const rotated = await exchangeRunnerPairing(pool, { ...exchangeInput, codeHash: rotationHash });
    expect(rotated.runner.id).toBe(exchanged.runner.id);
    const rotatedKeys = await pool.query<{ id: string; capabilities: unknown; token_hash: string }>(
      `SELECT k.id, k.capabilities, k.token_hash
       FROM api_keys k
       JOIN runner_registrations r ON r.api_key_id = k.id
       WHERE r.project_id = $1 AND r.runner_key = $2`,
      [projectId, exchangeInput.runnerKey],
    );
    expect(rotatedKeys.rows).toHaveLength(1);
    expect(rotatedKeys.rows[0]?.capabilities).toEqual(['execution']);
    expect(rotatedKeys.rows[0]?.token_hash).not.toBe(rotated.runnerToken);
    await expect(exchangeRunnerPairing(pool, exchangeInput)).rejects.toThrow('already been consumed');
    await expect(exchangeRunnerPairing(pool, {
      ...exchangeInput,
      codeHash: hashRunnerPairingCode('unknown-code'),
    })).rejects.toThrow('not found');

    const expiredHash = hashRunnerPairingCode(`pairing-${Date.now()}-expired`);
    const expired = await createRunnerPairing(pool, {
      projectId,
      codeHash: expiredHash,
      expiresAt: new Date(Date.now() + 60_000),
      createdBy: 'admin@example.test',
      name: 'Expired runner',
    });
    await pool.query(
      `UPDATE runner_pairings
       SET created_at = now() - interval '2 seconds', expires_at = now() - interval '1 second'
       WHERE id = $1`,
      [expired.id],
    );
    await expect(exchangeRunnerPairing(pool, { ...exchangeInput, codeHash: expiredHash }))
      .rejects.toThrow('expired');

    const concurrentHash = hashRunnerPairingCode(`pairing-${Date.now()}-concurrent`);
    await createRunnerPairing(pool, {
      projectId,
      codeHash: concurrentHash,
      expiresAt: new Date(Date.now() + 60_000),
      createdBy: 'admin@example.test',
      name: 'Concurrent runner',
    });
    const concurrent = await Promise.allSettled([
      exchangeRunnerPairing(pool, { ...exchangeInput, codeHash: concurrentHash, runnerKey: `concurrent-a-${Date.now()}` }),
      exchangeRunnerPairing(pool, { ...exchangeInput, codeHash: concurrentHash, runnerKey: `concurrent-b-${Date.now()}` }),
    ]);
    expect(concurrent.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(concurrent.filter(result => result.status === 'rejected')).toHaveLength(1);
  });

  it('resolves one runner by API key and prevents duplicate non-null bindings', async () => {
    const unpairedA = await registerRunner(pool, {
      projectId,
      runnerKey: `unpaired-a-${Date.now()}`,
      name: 'Unpaired A',
      capabilities: [{ kind: 'execution', stages: ['implementation'] }],
    });
    const unpairedB = await registerRunner(pool, {
      projectId,
      runnerKey: `unpaired-b-${Date.now()}`,
      name: 'Unpaired B',
      capabilities: [{ kind: 'execution', stages: ['implementation'] }],
    });
    expect(unpairedA.id).not.toBe(unpairedB.id);

    const tokenHash = `runner-binding-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const apiKey = await pool.query<{ id: string }>(
      `INSERT INTO api_keys (name, token_hash, role, project_id)
       VALUES ('runner-binding', $1, 'worker', $2) RETURNING id`,
      [tokenHash, projectId],
    );
    const apiKeyId = apiKey.rows[0]!.id;
    const runnerKey = `api-key-bound-${Date.now()}`;
    const runner = await registerRunner(pool, {
      projectId,
      apiKeyId,
      runnerKey,
      name: 'API-key bound runner',
      capabilities: [{ kind: 'execution', stages: ['implementation'] }],
    });
    const resolved = await getRunnerRegistrationByApiKey(pool, { projectId, apiKeyId });
    expect(resolved?.id).toBe(runner.id);
    expect(await getRunnerRegistrationByApiKey(pool, { projectId: otherProjectId, apiKeyId })).toBeNull();
    await expect(registerRunner(pool, {
      projectId,
      apiKeyId,
      runnerKey: `${runnerKey}-duplicate`,
      name: 'Duplicate API-key runner',
      capabilities: [{ kind: 'execution', stages: ['implementation'] }],
    })).rejects.toMatchObject({ code: '23505' });
  });

  it('walks an execution from queued through capability claim to completed or failed terminal state', async () => {
    const executionSnapshot = {
      identity: {
        provider: 'jira' as const,
        siteUrl: 'https://acme.atlassian.net',
        projectKey: 'APP',
        issueKey: `APP-${Date.now()}`,
        issueId: `execution-issue-${Date.now()}`,
      },
      revision: { revision: '1', hash: `sha256:execution-${Date.now()}` },
      fields: { summary: 'Implement payments', description: null, labels: [], customFields: {} },
    };
    const created = await createExecution(pool, {
      projectId,
      integrationId,
      snapshot: executionSnapshot,
      createdBy: 'integration-test',
      idempotencyKey: `execution-walking-skeleton-${Date.now()}`,
    });

    expect((await getExecution(pool, projectId, created.session.id))?.status).toBe('queued');
    const claim = await claimExecutionJob(pool, {
      projectId,
      ownerId: `execution-runner-${Date.now()}`,
      leaseSeconds: 60,
    });
    expect(claim?.job.id).toBe(created.job.id);
    expect(claim?.job.payload).toEqual({
      primitive: 'execution',
      sessionId: created.session.id,
      stage: 'implementation',
    });
    expect((await getExecution(pool, projectId, created.session.id))?.status).toBe('running');

    const completed = await completeExecutionJob(pool, {
      projectId,
      jobId: created.job.id,
      lease: claim!.lease,
      result: { kind: 'execution_completed', deliveries: [] },
    });
    expect(completed?.status).toBe('succeeded');
    expect((await getExecution(pool, projectId, created.session.id))?.status).toBe('completed');

    const failedCreated = await createExecution(pool, {
      projectId,
      integrationId,
      snapshot: executionSnapshot,
      createdBy: 'integration-test',
      idempotencyKey: `execution-failed-${Date.now()}`,
    });
    const failedClaim = await claimExecutionJob(pool, {
      projectId,
      ownerId: `execution-failed-runner-${Date.now()}`,
      leaseSeconds: 60,
    });
    expect(failedClaim?.job.id).toBe(failedCreated.job.id);
    await expect(completeExecutionJob(pool, {
      projectId,
      jobId: failedCreated.job.id,
      lease: failedClaim!.lease,
      result: { kind: 'execution_failed', error: 'agent failed', retryable: true },
    })).resolves.toMatchObject({ status: 'succeeded' });
    expect((await getExecution(pool, projectId, failedCreated.session.id))?.status).toBe('failed');
  });
});
