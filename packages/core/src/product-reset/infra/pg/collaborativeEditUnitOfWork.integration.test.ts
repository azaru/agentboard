import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '../../../db.js';
import { migrate } from '../../../migrate.js';
import { shouldSkipIntegrationTests } from '../../../integrationTestGuard.js';
import {
  answerQuestion,
  approveProposal,
  claimAgentJob,
  completeAgentJob,
  startCollaborativeEdit,
} from '../../application/useCases.js';
import type {
  CollaborativeEditPorts,
  IdGenerator,
  JiraIssueReader,
  WorkspaceUrlFactory,
} from '../../application/ports.js';
import type {
  JiraIssueIdentity,
  JiraIssueLocator,
  JiraIssueSnapshot,
  JiraRevision,
} from '../../domain/types.js';
import { createPostgresCollaborativeEditUnitOfWork } from './collaborativeEditUnitOfWork.js';
import { getAgentJob } from './agentJobs.js';

const DB_URL = process.env['DATABASE_URL'];

class UuidIds implements IdGenerator {
  next(): string { return randomUUID(); }
}

class FakeJira implements JiraIssueReader {
  constructor(
    private readonly integrationId: string,
    private readonly snapshot: JiraIssueSnapshot,
  ) {}

  async readIssue(input: { projectId: string; locator: JiraIssueLocator }): Promise<{
    integrationId: string;
    snapshot: JiraIssueSnapshot;
  }> {
    return {
      integrationId: this.integrationId,
      snapshot: this.snapshot,
    };
  }
}

const workspaceUrls: WorkspaceUrlFactory = {
  create: ({ projectId, sessionId }) => `https://agentboard.local/projects/${projectId}/collaborative-edits/${sessionId}`,
};

describe.skipIf(shouldSkipIntegrationTests())('CollaborativeEdit PostgreSQL unit of work', () => {
  let pool: pg.Pool;
  let projectId: string;
  let otherProjectId: string;
  let integrationId: string;

  beforeAll(async () => {
    if (!DB_URL) throw new Error('DATABASE_URL is required when integration tests are enabled');
    await migrate(DB_URL);
    pool = createPool(DB_URL);
    const organization = await pool.query<{ id: string }>(
      `SELECT id FROM organizations WHERE slug = 'default' LIMIT 1`,
    );
    const organizationId = organization.rows[0]!.id;
    const suffix = randomUUID();
    const project = await pool.query<{ id: string }>(
      `INSERT INTO projects (organization_id, name, slug) VALUES ($1, $2, $3) RETURNING id`,
      [organizationId, `uow-${suffix}`, `uow-${suffix}`],
    );
    projectId = project.rows[0]!.id;
    const integration = await pool.query<{ id: string }>(
      `INSERT INTO project_integrations (project_id, provider, name)
       VALUES ($1, 'jira', $2) RETURNING id`,
      [projectId, `uow-jira-${suffix}`],
    );
    integrationId = integration.rows[0]!.id;
    const otherProject = await pool.query<{ id: string }>(
      `INSERT INTO projects (organization_id, name, slug) VALUES ($1, $2, $3) RETURNING id`,
      [organizationId, `uow-other-${suffix}`, `uow-other-${suffix}`],
    );
    otherProjectId = otherProject.rows[0]!.id;
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query('DELETE FROM projects WHERE id = ANY($1::uuid[])', [[projectId, otherProjectId]]);
    await pool.end();
  });

  it('runs the policy through one PG client, fences scope, rolls back failures, and replays idempotently', async () => {
    const jiraIssue: JiraIssueIdentity = {
      provider: 'jira',
      siteUrl: 'https://acme.atlassian.net',
      projectKey: 'APP',
      issueKey: `APP-${Date.now()}`,
      issueId: `uow-${randomUUID()}`,
    };
    const initialRevision: JiraRevision = { revision: '1', hash: 'hash-1' };
    const jiraSnapshot: JiraIssueSnapshot = {
      identity: jiraIssue,
      revision: initialRevision,
      fields: { summary: 'Original', description: null, labels: [], customFields: {} },
    };
    const jiraLocator: JiraIssueLocator = {
      provider: 'jira',
      siteUrl: jiraIssue.siteUrl,
      projectKey: jiraIssue.projectKey,
      issueKey: jiraIssue.issueKey,
    };
    const ports: CollaborativeEditPorts = {
      unitOfWork: createPostgresCollaborativeEditUnitOfWork(pool),
      jira: new FakeJira(integrationId, jiraSnapshot),
      clock: { now: () => new Date() },
      ids: new UuidIds(),
      workspaceUrls,
    };

    const started = await startCollaborativeEdit(ports, {
      projectId,
      createdBy: 'integration-test',
      jiraIssue: jiraLocator,
      stage: 'business_refinement',
      idempotencyKey: `start-${randomUUID()}`,
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.value.workspaceLinkEnqueue).toBe('enqueued');
    expect(started.value.job).not.toBeNull();

    const replay = await startCollaborativeEdit(ports, {
      projectId,
      createdBy: 'different-actor',
      jiraIssue,
      stage: 'business_refinement',
      idempotencyKey: started.value.session.startIdempotencyKey,
    });
    expect(replay.ok && replay.value.kind === 'already_started').toBe(true);
    if (!replay.ok || replay.value.kind !== 'already_started') return;
    expect(replay.value.session.id).toBe(started.value.session.id);
    expect(replay.value.workspaceLinkJobId).toBeNull();

    const unauthorizedRead = await ports.unitOfWork.run(tx => tx.sessions.getById({
      projectId: otherProjectId,
      sessionId: started.value.session.id,
    }));
    expect(unauthorizedRead).toBeNull();
    const unauthorizedTurns = await ports.unitOfWork.run(tx => tx.conversations.listTurns({
      projectId: otherProjectId,
      sessionId: started.value.session.id,
    }));
    expect(unauthorizedTurns).toHaveLength(0);

    const claimed = await claimAgentJob(ports, {
      projectId,
      ownerId: 'runner-1',
      leaseDurationMs: 60_000,
    });
    expect(claimed.ok && claimed.value.kind === 'claimed').toBe(true);
    if (!claimed.ok || claimed.value.kind !== 'claimed') return;
    const question = await completeAgentJob(ports, {
      projectId,
      jobId: claimed.value.job.id,
      lease: claimed.value.lease,
      result: {
        kind: 'question',
        question: {
          prompt: 'Who owns this workflow?',
          rationale: 'The available sources do not decide ownership.',
          evidence: [],
        },
      },
    });
    expect(question.ok && question.value.kind === 'question_recorded').toBe(true);
    if (!question.ok || question.value.kind !== 'question_recorded') return;

    const wrongProjectCompletion = await completeAgentJob(ports, {
      projectId: otherProjectId,
      jobId: claimed.value.job.id,
      lease: claimed.value.lease,
      result: {
        kind: 'question',
        question: { prompt: 'Must be rejected', rationale: 'Wrong project', evidence: [] },
      },
    });
    expect(wrongProjectCompletion.ok).toBe(false);
    if (!wrongProjectCompletion.ok) expect(wrongProjectCompletion.error.code).toBe('job_not_found');

    const wrongProjectAnswer = await answerQuestion(ports, {
      projectId: otherProjectId,
      sessionId: question.value.session.id,
      questionId: question.value.turn.id,
      answer: 'Wrong project must not write',
      author: 'attacker',
      idempotencyKey: `wrong-${randomUUID()}`,
    });
    expect(wrongProjectAnswer.ok).toBe(false);
    if (!wrongProjectAnswer.ok) expect(wrongProjectAnswer.error.code).toBe('session_not_found');

    const answers = await Promise.all([
      answerQuestion(ports, {
        projectId,
        sessionId: question.value.session.id,
        questionId: question.value.turn.id,
        answer: 'Operations owns it.',
        author: 'human-1',
        idempotencyKey: `answer-a-${randomUUID()}`,
      }),
      answerQuestion(ports, {
        projectId,
        sessionId: question.value.session.id,
        questionId: question.value.turn.id,
        answer: 'Operations owns it.',
        author: 'human-2',
        idempotencyKey: `answer-b-${randomUUID()}`,
      }),
    ]);
    expect(answers.filter(answer => answer.ok)).toHaveLength(1);
    const answered = answers.find(answer => answer.ok);
    if (!answered?.ok || answered.value.kind !== 'answered') return;

    const continuation = await claimAgentJob(ports, {
      projectId,
      ownerId: 'runner-2',
      leaseDurationMs: 60_000,
    });
    expect(continuation.ok && continuation.value.kind === 'claimed').toBe(true);
    if (!continuation.ok || continuation.value.kind !== 'claimed') return;

    const rejectedProposal = await completeAgentJob(ports, {
      projectId,
      jobId: continuation.value.job.id,
      lease: continuation.value.lease,
      result: {
        kind: 'proposal',
        baseRevision: { revision: 'stale', hash: 'stale-hash' },
        patch: { summary: 'A better summary' },
        evidence: [],
      },
    });
    expect(rejectedProposal.ok).toBe(false);
    expect(await getAgentJob(pool, {
      projectId,
      jobId: continuation.value.job.id,
    })).toMatchObject({ status: 'running' });
    const proposal = await completeAgentJob(ports, {
      projectId,
      jobId: continuation.value.job.id,
      lease: continuation.value.lease,
      result: {
        kind: 'proposal',
        baseRevision: initialRevision,
        patch: { summary: 'A better summary' },
        evidence: [],
      },
    });
    expect(proposal.ok && proposal.value.kind === 'proposal_recorded').toBe(true);
    if (!proposal.ok || proposal.value.kind !== 'proposal_recorded') return;

    const approval = await approveProposal(ports, {
      projectId,
      sessionId: proposal.value.session.id,
      proposalId: proposal.value.session.proposalId!,
      expectedRevision: initialRevision,
      idempotencyKey: `publish-${randomUUID()}`,
    });
    expect(approval.ok && approval.value.kind === 'publishing').toBe(true);
    if (!approval.ok || approval.value.kind !== 'publishing') return;
    expect(approval.value.session.status).toBe('publishing');
  });
});
