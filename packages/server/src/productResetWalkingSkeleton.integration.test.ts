import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AgentJobClaimResponseSchema,
  AgentJobCompleteResponseSchema,
  CollaborativeEditApprovalResultSchema,
  CollaborativeEditSessionDetailSchema,
  CollaborativeEditSessionPublicSchema,
  RepositoryMappingSchema,
  RunnerPairingCreatedSchema,
  RunnerPairingExchangeResultSchema,
  type AgentJobClaimResponse,
  type CollaborativeEditApprovalAccepted,
  type CollaborativeEditSessionPublic,
  type JiraIssueIdentity,
  type JiraIssueLocator,
  type JiraIssuePatch,
  type JiraIssueRevision,
  type JiraIssueSnapshot,
} from '@agentboard/contracts';
import { createApiKey, createProjectWithIntegrations, deleteProject } from '@agentboard/core';
import {
  createPool,
  getOutboxJob,
  migrate,
  shouldSkipIntegrationTests,
} from '@agentboard/core/infra';
import type { Pool } from 'pg';
import { buildServer } from './app.js';
import { createProductResetHttpService } from './http/productResetServiceImpl.js';
import {
  processDueProductResetOutboxJobs,
  type ProductResetOutboxDependencies,
} from './productResetOutbox.js';

const DATABASE_URL = process.env['DATABASE_URL'];
type ServerApp = Awaited<ReturnType<typeof buildServer>>;
type ApplyPatchInput = Parameters<NonNullable<ProductResetOutboxDependencies['applyJiraIssuePatch']>>[0];
type GitHubFetchMock = ReturnType<typeof setupProviderFakes>;

interface ProviderState {
  currentSnapshot: JiraIssueSnapshot;
  appliedMutationCount: number;
  workspaceLinks: Array<{ sessionId: string; workspaceUrl: string }>;
}

interface WalkingSkeletonFixture {
  pool: Pool;
  app: ServerApp;
  projectId: string;
  adminToken: string;
  adminKeyName: string;
  issue: JiraIssueIdentity;
  initialRevision: JiraIssueRevision;
  publishedRevision: JiraIssueRevision;
  initialLocator: JiraIssueLocator;
  patch: JiraIssuePatch;
  provider: ProviderState;
}

interface RunnerIdentity {
  token: string;
  id: string;
}

interface AgentConversationClaims {
  continuation: AgentJobClaimResponse;
}

interface ApprovedPublication {
  approval: CollaborativeEditApprovalAccepted;
}

describe.skipIf(shouldSkipIntegrationTests())('product-reset walking skeleton', () => {
  let fixture: WalkingSkeletonFixture | undefined;

  beforeAll(async () => {
    fixture = await createWalkingSkeletonFixture();
  });

  afterAll(async () => {
    if (!fixture) return;
    vi.unstubAllGlobals();
    await fixture.app.close();
    await disposeWalkingSkeletonResources(fixture.pool, fixture.projectId, fixture.adminKeyName);
  });

  it('runs the collaborative edit flow through HTTP, Postgres, leasing, provider boundaries, and retryable outbox effects', async () => {
    const testFixture = fixture!;
    const githubFetch = setupProviderFakes();
    const session = await createSessionAndDeliverWorkspaceLink(testFixture);
    const runner = await pairRunnerAndMapRepositories(testFixture, githubFetch);
    const claims = await runQuestionAndAnswerPhase(testFixture, session, runner);
    const publication = await proposeAndApprovePhase(testFixture, session, runner, claims);
    await replayJiraUpdateOutboxAndAssertCompletion(testFixture, session, publication);
  });
});

async function createWalkingSkeletonFixture(): Promise<WalkingSkeletonFixture> {
  if (!DATABASE_URL) throw new Error('DATABASE_URL is required when integration tests are enabled');
  if (!process.env['AGENTBOARD_CREDENTIALS_KEY']) {
    throw new Error('AGENTBOARD_CREDENTIALS_KEY is required when integration tests are enabled');
  }

  await migrate(DATABASE_URL);
  const pool = createPool(DATABASE_URL);
  let projectId: string | undefined;
  let adminKeyName: string | undefined;
  let app: ServerApp | undefined;

  try {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const issue: JiraIssueIdentity = {
      provider: 'jira',
      siteUrl: 'https://jira.example.test',
      projectKey: 'OPS',
      issueKey: 'OPS-42',
      issueId: 'jira-issue-42',
    };
    const initialRevision: JiraIssueRevision = { revision: '17', hash: 'jira-hash-17' };
    const publishedRevision: JiraIssueRevision = { revision: '18', hash: 'jira-hash-18' };
    const initialLocator: JiraIssueLocator = {
      provider: 'jira',
      siteUrl: issue.siteUrl,
      projectKey: issue.projectKey,
      issueKey: issue.issueKey,
    };
    const patch: JiraIssuePatch = { summary: 'Refined operational workflow' };
    const provider: ProviderState = {
      currentSnapshot: {
        identity: issue,
        revision: initialRevision,
        fields: {
          summary: 'Original operational workflow',
          description: null,
          labels: [],
          customFields: {},
        },
      },
      appliedMutationCount: 0,
      workspaceLinks: [],
    };

    const provisioned = await createProjectWithIntegrations(pool, {
      name: `Product reset walking skeleton ${suffix}`,
      slug: `product-reset-walking-skeleton-${suffix}`,
      integrations: [
        {
          provider: 'jira',
          name: 'jira',
          config: { siteUrl: issue.siteUrl },
          credentials: {
            baseUrl: issue.siteUrl,
            email: 'walking-skeleton@example.test',
            apiToken: 'encrypted-jira-token',
          },
          enabled: true,
        },
        {
          provider: 'confluence',
          name: 'confluence',
          config: {
            readThroughPages: [{
              pageId: 'page-42',
              pageUrl: 'https://confluence.example.test/wiki/spaces/OPS/pages/page-42',
            }],
          },
          credentials: {
            baseUrl: 'https://confluence.example.test',
            email: 'walking-skeleton@example.test',
            apiToken: 'encrypted-confluence-token',
          },
          enabled: true,
        },
        {
          provider: 'github_prs',
          name: 'github',
          config: { repository: 'acme/app' },
          credentials: {
            apiBaseUrl: 'https://api.github.com',
            token: 'encrypted-github-token',
          },
          enabled: true,
        },
      ],
    });
    const project = provisioned.project;
    projectId = project.id;
    adminKeyName = `product-reset-walking-skeleton-admin-${suffix}`;
    const admin = await createApiKey(pool, adminKeyName, 'admin');
    const jira = provisioned.integrations.find(integration => integration.provider === 'jira')!;

    const persistedIntegrations = await pool.query<{
      provider: string;
      enabled: boolean;
      credentials_ciphertext: string | null;
    }>(
      `SELECT provider, enabled, credentials_ciphertext
       FROM project_integrations
       WHERE project_id = $1
       ORDER BY provider`,
      [project.id],
    );
    expect(persistedIntegrations.rows).toHaveLength(3);
    expect(persistedIntegrations.rows.every(row => row.enabled && row.credentials_ciphertext !== null)).toBe(true);

    const jiraReader = {
      readIssue: async () => ({
        integrationId: jira.id,
        snapshot: provider.currentSnapshot,
      }),
    };
    const contextReader = {
      readConfluence: async () => [{
        reference: {
          kind: 'confluence' as const,
          pageId: 'page-42',
          pageVersion: '7',
          pageUrl: 'https://confluence.example.test/wiki/spaces/OPS/pages/page-42',
        },
        title: 'Operations context',
        body: 'The operations team owns the workflow acceptance decision.',
      }],
    };
    app = await buildServer({
      pool,
      workspaceBaseUrl: 'https://agentboard.example.test',
      serveUi: false,
      productResetService: createProductResetHttpService({
        pool,
        workspaceBaseUrl: 'https://agentboard.example.test',
        jira: jiraReader,
        context: contextReader,
      }),
    });
    await app.ready();

    return {
      pool,
      app,
      projectId: project.id,
      adminToken: admin.token,
      adminKeyName,
      issue,
      initialRevision,
      publishedRevision,
      initialLocator,
      patch,
      provider,
    };
  } catch (error) {
    try {
      await app?.close();
    } catch {
      // Preserve the original setup failure; resource cleanup remains best effort.
    }
    try {
      await disposeWalkingSkeletonResources(pool, projectId, adminKeyName);
    } catch {
      // Preserve the original setup failure; dispose closes the pool in finally.
    }
    throw error;
  }
}

async function disposeWalkingSkeletonResources(
  pool: Pool,
  projectId: string | undefined,
  adminKeyName: string | undefined,
): Promise<void> {
  try {
    if (!projectId) return;
    await pool.query('DELETE FROM runner_pairings WHERE project_id = $1', [projectId]);
    await pool.query('DELETE FROM runner_registrations WHERE project_id = $1', [projectId]);
    if (adminKeyName) {
      await pool.query(
        'DELETE FROM api_keys WHERE project_id = $1 OR name = $2',
        [projectId, adminKeyName],
      );
    }
    await deleteProject(pool, projectId);
  } finally {
    await pool.end();
  }
}

function setupProviderFakes() {
  const githubFetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const segments = url.pathname.split('/').filter(Boolean);
    const owner = segments.at(-2);
    const name = segments.at(-1);
    if (segments.length !== 3 || segments[0] !== 'repos' || owner !== 'acme' || !name || !['app', 'shared'].includes(name)) {
      return new Response(JSON.stringify({ error: 'unexpected GitHub request' }), { status: 404 });
    }
    const repositoryId = name === 'app' ? 4101 : 4102;
    return new Response(JSON.stringify({
      id: repositoryId,
      owner: { login: owner },
      name,
      full_name: `${owner}/${name}`,
      html_url: `https://github.com/${owner}/${name}`,
      default_branch: 'main',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', githubFetch);
  return githubFetch;
}

async function createSessionAndDeliverWorkspaceLink(
  fixture: WalkingSkeletonFixture,
): Promise<CollaborativeEditSessionPublic> {
  const createSession = await fixture.app.inject({
    method: 'POST',
    url: `/v1/projects/${fixture.projectId}/collaborative-edit-sessions`,
    headers: authHeader(fixture.adminToken),
    payload: {
      stage: 'business_refinement',
      // Humans use the Jira key; the provider boundary resolves issueId.
      jiraIssue: fixture.initialLocator,
      idempotencyKey: 'walking-skeleton:start',
    },
  });
  expect(createSession.statusCode).toBe(201);
  const session = CollaborativeEditSessionPublicSchema.parse(JSON.parse(createSession.body));
  expect(session.status).toBe('queued');
  expect(session.jiraIssue).toEqual(fixture.issue);
  expect(session.workspaceUrl).toBe(
    `https://agentboard.example.test/ui/projects/${fixture.projectId}/collaborative-edits/${session.id}`,
  );
  expect(session.activeJobId).toBeTruthy();

  const linkDelivery = vi.fn(async (input: {
    identity: JiraIssueIdentity;
    credentials: Record<string, unknown>;
    sessionId: string;
    workspaceUrl: string;
  }) => {
    expect(input.identity).toEqual(fixture.issue);
    expect(input.credentials).toMatchObject({ apiToken: 'encrypted-jira-token' });
    fixture.provider.workspaceLinks.push({ sessionId: input.sessionId, workspaceUrl: input.workspaceUrl });
    return { globalId: `agentboard:workspace:${input.sessionId}`, workspaceUrl: input.workspaceUrl };
  });
  await processDueProductResetOutboxJobs(fixture.pool, {
    workerId: 'walking-skeleton-link-worker',
    upsertJiraWorkspaceLink: linkDelivery as ProductResetOutboxDependencies['upsertJiraWorkspaceLink'],
  });
  expect(linkDelivery).toHaveBeenCalledTimes(1);
  expect(fixture.provider.workspaceLinks).toEqual([{ sessionId: session.id, workspaceUrl: session.workspaceUrl }]);

  const linkRows = await fixture.pool.query<{ id: string; status: string }>(
    `SELECT id, status FROM outbox_jobs
     WHERE project_id = $1 AND kind = 'jira_workspace_link'`,
    [fixture.projectId],
  );
  expect(linkRows.rows).toHaveLength(1);
  expect(linkRows.rows[0]?.status).toBe('succeeded');
  return session;
}

async function pairRunnerAndMapRepositories(
  fixture: WalkingSkeletonFixture,
  githubFetch: GitHubFetchMock,
): Promise<RunnerIdentity> {
  const pairingResponse = await fixture.app.inject({
    method: 'POST',
    url: `/v1/projects/${fixture.projectId}/runner-pairings`,
    headers: authHeader(fixture.adminToken),
    payload: { name: 'Walking skeleton runner' },
  });
  expect(pairingResponse.statusCode).toBe(201);
  const pairing = RunnerPairingCreatedSchema.parse(JSON.parse(pairingResponse.body));

  const exchangedResponse = await fixture.app.inject({
    method: 'POST',
    url: '/v1/runner-pairings/exchange',
    payload: {
      pairingCode: pairing.pairingCode,
      runnerKey: 'walking-skeleton-runner',
      name: 'Walking skeleton runner',
      runnerVersion: 'test-1',
      protocolVersion: 'product-reset/1',
      capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement'] }],
    },
  });
  expect(exchangedResponse.statusCode).toBe(201);
  const exchanged = RunnerPairingExchangeResultSchema.parse(JSON.parse(exchangedResponse.body));

  for (const repository of [
    { name: 'app', mappingKey: 'primary' },
    { name: 'shared', mappingKey: 'shared' },
  ]) {
    const repositoryResponse = await fixture.app.inject({
      method: 'POST',
      url: `/v1/projects/${fixture.projectId}/repositories`,
      headers: authHeader(fixture.adminToken),
      payload: {
        repository: { provider: 'github', owner: 'acme', name: repository.name },
        mappingKey: repository.mappingKey,
      },
    });
    expect(repositoryResponse.statusCode).toBe(201);
    const mapping = RepositoryMappingSchema.parse(JSON.parse(repositoryResponse.body));
    expect(mapping.repository.repositoryId).toBe(repository.name === 'app' ? '4101' : '4102');
    expect(mapping.repository.fullName).toBe(`acme/${repository.name}`);
  }
  expect(githubFetch).toHaveBeenCalledTimes(2);

  return { token: exchanged.runnerToken, id: exchanged.runner.id };
}

async function runQuestionAndAnswerPhase(
  fixture: WalkingSkeletonFixture,
  session: CollaborativeEditSessionPublic,
  runner: RunnerIdentity,
): Promise<AgentConversationClaims> {
  const workerHeaders = authHeader(runner.token);
  const firstClaimResponse = await fixture.app.inject({
    method: 'POST',
    url: `/v1/projects/${fixture.projectId}/agent-jobs/claim`,
    headers: workerHeaders,
    payload: { leaseDurationSeconds: 120 },
  });
  expect(firstClaimResponse.statusCode).toBe(200);
  const firstClaim = AgentJobClaimResponseSchema.parse(JSON.parse(firstClaimResponse.body));
  expect(firstClaim.job.id).toBe(session.activeJobId);
  expect(firstClaim.lease.ownerId).toBe(runner.id);
  expect(firstClaim.context.jiraIssue).toEqual(fixture.provider.currentSnapshot);
  expect(firstClaim.context.confluenceInputs).toHaveLength(1);
  expect(firstClaim.context.confluenceInputs[0]?.body).toContain('operations team');
  expect(firstClaim.context.repositories).toHaveLength(2);
  expect(firstClaim.context.repositories.map(repository => repository.repository.fullName).sort()).toEqual([
    'acme/app',
    'acme/shared',
  ]);

  const questionResponse = await fixture.app.inject({
    method: 'POST',
    url: `/v1/projects/${fixture.projectId}/agent-jobs/${firstClaim.job.id}/complete`,
    headers: workerHeaders,
    payload: {
      lease: firstClaim.lease,
      result: {
        kind: 'question',
        question: {
          prompt: 'Which team owns the workflow acceptance?',
          rationale: 'The repository and Jira issue do not establish ownership.',
          evidence: [],
        },
      },
    },
  });
  expect(questionResponse.statusCode).toBe(200);
  expect(AgentJobCompleteResponseSchema.parse(JSON.parse(questionResponse.body)).status).toBe('succeeded');

  const questionWorkspaceResponse = await fixture.app.inject({
    method: 'GET',
    url: `/v1/projects/${fixture.projectId}/collaborative-edit-sessions/${session.id}/workspace`,
    headers: authHeader(fixture.adminToken),
  });
  expect(questionWorkspaceResponse.statusCode).toBe(200);
  const questionWorkspace = CollaborativeEditSessionDetailSchema.parse(JSON.parse(questionWorkspaceResponse.body));
  expect(questionWorkspace.status).toBe('needs_human');
  const question = questionWorkspace.conversation.find(turn => turn.kind === 'question');
  expect(question).toBeDefined();
  if (!question || question.kind !== 'question') throw new Error('Expected an open question');
  expect(question.status).toBe('open');

  const answerResponse = await fixture.app.inject({
    method: 'POST',
    url: `/v1/projects/${fixture.projectId}/collaborative-edit-sessions/${session.id}/answer`,
    headers: authHeader(fixture.adminToken),
    payload: {
      questionId: question.id,
      answer: 'Operations owns the workflow acceptance.',
      idempotencyKey: 'walking-skeleton:answer:1',
    },
  });
  expect(answerResponse.statusCode).toBe(200);
  const answeredWorkspace = CollaborativeEditSessionDetailSchema.parse(JSON.parse(answerResponse.body));
  expect(answeredWorkspace.status).toBe('agent_working');
  expect(answeredWorkspace.conversation.some(turn => turn.kind === 'answer' && turn.questionId === question.id)).toBe(true);
  expect(answeredWorkspace.activeJobId).not.toBeNull();

  const continuationClaimResponse = await fixture.app.inject({
    method: 'POST',
    url: `/v1/projects/${fixture.projectId}/agent-jobs/claim`,
    headers: workerHeaders,
    payload: { leaseDurationSeconds: 120 },
  });
  expect(continuationClaimResponse.statusCode).toBe(200);
  const continuation = AgentJobClaimResponseSchema.parse(JSON.parse(continuationClaimResponse.body));
  expect(continuation.job.id).not.toBe(firstClaim.job.id);
  expect(continuation.lease.ownerId).toBe(runner.id);
  expect(continuation.lease.fencingToken).not.toBe(firstClaim.lease.fencingToken);
  expect(continuation.context.conversation).toHaveLength(2);
  expect(continuation.context.repositories).toHaveLength(2);

  return { continuation };
}

async function proposeAndApprovePhase(
  fixture: WalkingSkeletonFixture,
  session: CollaborativeEditSessionPublic,
  runner: RunnerIdentity,
  claims: AgentConversationClaims,
): Promise<ApprovedPublication> {
  const proposalResponse = await fixture.app.inject({
    method: 'POST',
    url: `/v1/projects/${fixture.projectId}/agent-jobs/${claims.continuation.job.id}/complete`,
    headers: authHeader(runner.token),
    payload: {
      lease: claims.continuation.lease,
      result: {
        kind: 'proposal',
        baseRevision: fixture.initialRevision,
        patch: fixture.patch,
        rationale: 'The human answer resolves the remaining ownership question.',
        evidence: [
          {
            kind: 'repository',
            repository: claims.continuation.context.repositories[0]!.repository,
            sha: 'commit-app-17',
            path: 'README.md',
            lineStart: 1,
            lineEnd: 4,
            contentHash: 'content-app-readme',
          },
          {
            kind: 'confluence',
            pageId: 'page-42',
            pageVersion: '7',
            pageUrl: 'https://confluence.example.test/wiki/spaces/OPS/pages/page-42',
            anchor: 'ownership',
          },
        ],
      },
    },
  });
  expect(proposalResponse.statusCode).toBe(200);
  expect(AgentJobCompleteResponseSchema.parse(JSON.parse(proposalResponse.body)).status).toBe('succeeded');

  const draftResponse = await fixture.app.inject({
    method: 'GET',
    url: `/v1/projects/${fixture.projectId}/collaborative-edit-sessions/${session.id}/workspace`,
    headers: authHeader(fixture.adminToken),
  });
  expect(draftResponse.statusCode).toBe(200);
  const draft = CollaborativeEditSessionDetailSchema.parse(JSON.parse(draftResponse.body));
  expect(draft.status).toBe('draft_ready');
  expect(draft.proposal).not.toBeNull();
  expect(draft.proposal?.patch).toEqual(fixture.patch);
  expect(draft.proposal?.baseRevision).toEqual(fixture.initialRevision);
  const proposalId = draft.proposal?.proposalId;
  if (!proposalId) throw new Error('Expected a proposal id');

  const approvalResponse = await fixture.app.inject({
    method: 'POST',
    url: `/v1/projects/${fixture.projectId}/collaborative-edit-sessions/${session.id}/approve`,
    headers: authHeader(fixture.adminToken),
    payload: {
      proposalId,
      expectedRevision: fixture.initialRevision,
      idempotencyKey: 'walking-skeleton:approval:1',
    },
  });
  expect(approvalResponse.statusCode).toBe(200);
  const approval = CollaborativeEditApprovalResultSchema.parse(JSON.parse(approvalResponse.body));
  expect(approval.outcome).toBe('accepted');
  if (approval.outcome !== 'accepted') throw new Error('Expected an accepted approval');
  expect(approval.publishedAgainst).toEqual(fixture.initialRevision);

  const pendingUpdate = await getOutboxJob(fixture.pool, {
    projectId: fixture.projectId,
    jobId: approval.outboxJobId,
  });
  expect(pendingUpdate?.kind).toBe('jira_issue_update');
  expect(pendingUpdate?.status).toBe('pending');

  return { approval };
}

async function replayJiraUpdateOutboxAndAssertCompletion(
  fixture: WalkingSkeletonFixture,
  session: CollaborativeEditSessionPublic,
  publication: ApprovedPublication,
): Promise<void> {
  const applyPatch = vi.fn(async (input: ApplyPatchInput) => {
    expect(input.identity).toEqual(fixture.issue);
    expect(input.expectedRevision).toEqual(fixture.initialRevision);
    expect(input.patch).toEqual(fixture.patch);
    expect(input.credentials).toMatchObject({ apiToken: 'encrypted-jira-token' });
    if (fixture.provider.currentSnapshot.revision.revision === fixture.initialRevision.revision) {
      fixture.provider.currentSnapshot = {
        ...fixture.provider.currentSnapshot,
        revision: fixture.publishedRevision,
        fields: { ...fixture.provider.currentSnapshot.fields, ...fixture.patch },
      };
      fixture.provider.appliedMutationCount += 1;
      return { outcome: 'applied' as const, snapshot: fixture.provider.currentSnapshot };
    }
    return { outcome: 'already_applied' as const, snapshot: fixture.provider.currentSnapshot };
  });
  const lostAcknowledgement = vi.fn(async (
    ..._args: Parameters<NonNullable<ProductResetOutboxDependencies['markOutboxJobSucceeded']>>
  ) => null) as ProductResetOutboxDependencies['markOutboxJobSucceeded'];

  await expect(processDueProductResetOutboxJobs(fixture.pool, {
    workerId: 'walking-skeleton-update-worker',
    applyJiraIssuePatch: applyPatch,
    markOutboxJobSucceeded: lostAcknowledgement,
  })).rejects.toThrow('lost its lease fence before acknowledgement');
  expect(applyPatch).toHaveBeenCalledTimes(1);
  expect(fixture.provider.appliedMutationCount).toBe(1);

  const runningAfterLostAck = await getOutboxJob(fixture.pool, {
    projectId: fixture.projectId,
    jobId: publication.approval.outboxJobId,
  });
  expect(runningAfterLostAck?.status).toBe('running');
  await fixture.pool.query(
    `UPDATE outbox_jobs
     SET lease_expires_at = now() - interval '1 second'
     WHERE project_id = $1 AND id = $2`,
    [fixture.projectId, publication.approval.outboxJobId],
  );

  await processDueProductResetOutboxJobs(fixture.pool, {
    workerId: 'walking-skeleton-retry-worker',
    applyJiraIssuePatch: applyPatch,
  });
  expect(applyPatch).toHaveBeenCalledTimes(2);
  expect(fixture.provider.appliedMutationCount).toBe(1);
  expect(fixture.provider.workspaceLinks).toHaveLength(1);

  const completedUpdate = await getOutboxJob(fixture.pool, {
    projectId: fixture.projectId,
    jobId: publication.approval.outboxJobId,
  });
  expect(completedUpdate?.status).toBe('succeeded');
  expect(completedUpdate?.resultJiraRevision).toBe(fixture.publishedRevision.revision);
  expect(completedUpdate?.resultJiraHash).toBe(fixture.publishedRevision.hash);

  const finalWorkspaceResponse = await fixture.app.inject({
    method: 'GET',
    url: `/v1/projects/${fixture.projectId}/collaborative-edit-sessions/${session.id}/workspace`,
    headers: authHeader(fixture.adminToken),
  });
  expect(finalWorkspaceResponse.statusCode).toBe(200);
  const completedWorkspace = CollaborativeEditSessionDetailSchema.parse(JSON.parse(finalWorkspaceResponse.body));
  expect(completedWorkspace.status).toBe('completed');
  expect(completedWorkspace.proposal).toBeNull();
  expect(completedWorkspace.currentIssue?.revision).toEqual(fixture.publishedRevision);
  expect(completedWorkspace.currentIssue?.fields.summary).toBe(fixture.patch.summary);
}

function authHeader(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}
