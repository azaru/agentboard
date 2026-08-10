import { describe, expect, it } from 'vitest';
import {
  AgentJobClaimContextSchema,
  AgentJobCompleteInputSchema,
  AgentJobFailInputSchema,
  AgentJobHeartbeatInputSchema,
  AgentJobPayloadSchema,
  AgentJobResultSchema,
  AgentJobStatusSchema,
  AnswerCollaborativeEditInputSchema,
  ApproveCollaborativeEditInputSchema,
  CollaborativeEditProposalSchema,
  CollaborativeEditSessionStatusSchema,
  CollaborativeEditStageKindSchema,
  CreateCollaborativeEditSessionInputSchema,
  CreateExecutionSessionInputSchema,
  ExecutionCompletedResultSchema,
  JiraCustomFieldsSchema,
  JiraIssueFieldsSchema,
  JiraIssuePatchSchema,
  JiraIssueSnapshotSchema,
  RepositoryEvidenceReferenceSchema,
  RepositoryMappingInputSchema,
  RunnerPairingCreateInputSchema,
  RunnerPairingExchangeInputSchema,
} from '../index.js';

const repository = {
  provider: 'github' as const,
  repositoryId: 'repo-123',
  owner: 'acme',
  name: 'payments',
  fullName: 'acme/payments',
};

const revision = {
  revision: 'jira-version-7',
  hash: 'sha256:issue-7',
};

const jiraIssue = {
  provider: 'jira' as const,
  siteUrl: 'https://acme.atlassian.net',
  projectKey: 'APP',
  issueKey: 'APP-1',
  issueId: '1001',
};
const jiraLocator = {
  provider: 'jira' as const,
  siteUrl: jiraIssue.siteUrl,
  projectKey: jiraIssue.projectKey,
  issueKey: jiraIssue.issueKey,
};
const repositoryLocator = {
  provider: 'github' as const,
  owner: repository.owner,
  name: repository.name,
};

const adfDescription = {
  version: 1 as const,
  type: 'doc' as const,
  content: [{
    type: 'paragraph',
    content: [{ type: 'text', text: 'The payment must be idempotent.' }],
  }],
};

const jiraSnapshot = {
  identity: jiraIssue,
  revision,
  fields: {
    summary: 'Payments',
    description: adfDescription,
    labels: ['payments'],
    customFields: {},
  },
};

const timestamp = '2026-08-10T10:00:00.000Z';

describe('product-reset contracts', () => {
  it('accepts only the two collaborative stages and documented DB lifecycle', () => {
    expect(CollaborativeEditStageKindSchema.safeParse('business_refinement').success).toBe(true);
    expect(CollaborativeEditStageKindSchema.safeParse('technical_resolution').success).toBe(true);
    expect(CollaborativeEditStageKindSchema.safeParse('implementation').success).toBe(false);
    expect(CollaborativeEditSessionStatusSchema.safeParse('draft_ready').success).toBe(true);
    expect(CollaborativeEditSessionStatusSchema.safeParse('conflict').success).toBe(false);
    expect(AgentJobStatusSchema.safeParse('running').success).toBe(true);
    expect(AgentJobStatusSchema.safeParse('leased').success).toBe(false);
  });

  it('keeps project-scoped create inputs atomic and free of redundant scope/revision', () => {
    expect(CreateCollaborativeEditSessionInputSchema.safeParse({
      stage: 'business_refinement',
      jiraIssue: jiraLocator,
      idempotencyKey: 'session-create-1',
    }).success).toBe(true);
    expect(CreateCollaborativeEditSessionInputSchema.safeParse({
      projectId: 'project-1',
      stage: 'business_refinement',
      jiraIssue: jiraLocator,
      idempotencyKey: 'session-create-1',
    }).success).toBe(false);
    expect(CreateCollaborativeEditSessionInputSchema.safeParse({
      stage: 'business_refinement',
      jiraIssue: jiraLocator,
      jiraRevision: revision,
      idempotencyKey: 'session-create-1',
    }).success).toBe(false);
    expect(CreateCollaborativeEditSessionInputSchema.safeParse({
      stage: 'business_refinement',
      jiraIssue,
    }).success).toBe(false);

    expect(CreateExecutionSessionInputSchema.safeParse({
      stage: 'implementation',
      jiraIssue: jiraLocator,
      idempotencyKey: 'execution-create-1',
    }).success).toBe(true);
    expect(CreateExecutionSessionInputSchema.safeParse({
      projectId: 'project-1',
      stage: 'implementation',
      jiraIssue: jiraLocator,
      idempotencyKey: 'execution-create-1',
    }).success).toBe(false);
  });

  it('accepts human Jira/GitHub locators while keeping provider identities canonical', () => {
    expect(CreateCollaborativeEditSessionInputSchema.safeParse({
      stage: 'business_refinement',
      jiraIssue: jiraLocator,
      idempotencyKey: 'locator-1',
    }).success).toBe(true);
    expect(RepositoryMappingInputSchema.safeParse({
      repository: { provider: 'github', fullName: 'Acme/Payments' },
      mappingKey: 'payments',
    }).success).toBe(true);
    expect(RepositoryMappingInputSchema.safeParse({
      repository: { provider: 'github', owner: 'acme', name: 'payments', repositoryId: 'browser-derived' },
      mappingKey: 'payments',
    }).success).toBe(false);
  });

  it('rejects Jira patch no-ops and fields outside the edit allow-list', () => {
    expect(JiraIssuePatchSchema.safeParse({ summary: 'Updated summary' }).success).toBe(true);
    expect(JiraIssuePatchSchema.safeParse({ description: adfDescription }).success).toBe(true);
    expect(JiraIssuePatchSchema.safeParse({ customFields: { customfield_10001: 'High' } }).success).toBe(true);
    expect(JiraIssuePatchSchema.safeParse({}).success).toBe(false);
    expect(JiraIssuePatchSchema.safeParse({ summary: 'Updated', status: 'Done' }).success).toBe(false);
    expect(JiraIssuePatchSchema.safeParse({ summary: 'Updated', description: { type: 'doc' } }).success).toBe(false);
  });

  it('restricts Jira custom fields to numeric customfield ids in snapshots and patches', () => {
    expect(JiraCustomFieldsSchema.safeParse({
      customfield_10001: 'High',
      customfield_20002: { enabled: true },
    }).success).toBe(true);

    for (const key of ['summary', 'description', 'arbitrary', 'customfield_name']) {
      expect(JiraCustomFieldsSchema.safeParse({ [key]: 'unexpected' }).success).toBe(false);
      expect(JiraIssueFieldsSchema.safeParse({
        ...jiraSnapshot.fields,
        customFields: { [key]: 'unexpected' },
      }).success).toBe(false);
      expect(JiraIssueSnapshotSchema.safeParse({
        ...jiraSnapshot,
        fields: {
          ...jiraSnapshot.fields,
          customFields: { [key]: 'unexpected' },
        },
      }).success).toBe(false);
      expect(JiraIssuePatchSchema.safeParse({
        summary: 'Updated summary',
        customFields: { [key]: 'unexpected' },
      }).success).toBe(false);
    }
  });

  it('requires idempotency for durable human mutations and strict approval concurrency', () => {
    expect(AnswerCollaborativeEditInputSchema.safeParse({
      questionId: 'question-1',
      answer: 'Support Stripe and Adyen.',
      idempotencyKey: 'answer-1',
    }).success).toBe(true);
    expect(AnswerCollaborativeEditInputSchema.safeParse({
      questionId: 'question-1',
      answer: 'Support Stripe and Adyen.',
    }).success).toBe(false);
    expect(AnswerCollaborativeEditInputSchema.safeParse({
      questionId: 'question-1',
      answer: 'Support Stripe and Adyen.',
      idempotencyKey: 'answer-1',
      commentsInJira: true,
    }).success).toBe(false);

    expect(ApproveCollaborativeEditInputSchema.safeParse({
      proposalId: 'proposal-1',
      expectedRevision: revision,
      idempotencyKey: 'approve-1',
    }).success).toBe(true);
    expect(ApproveCollaborativeEditInputSchema.safeParse({
      proposalId: 'proposal-1',
      expectedRevision: revision,
    }).success).toBe(false);
    expect(CollaborativeEditProposalSchema.safeParse({
      proposalId: 'proposal-1',
      baseRevision: revision,
      patch: { summary: 'Refined payment requirement' },
      evidence: [],
      createdAt: timestamp,
    }).success).toBe(true);
  });

  it('keeps repository evidence metadata-only and repository-relative', () => {
    const valid = RepositoryEvidenceReferenceSchema.safeParse({
      kind: 'repository',
      repository,
      sha: 'a'.repeat(40),
      path: 'src/payments/idempotency.ts',
      lineStart: 10,
      lineEnd: 25,
      contentHash: 'sha256:abc',
    });
    expect(valid.success).toBe(true);
    expect(RepositoryEvidenceReferenceSchema.safeParse({
      kind: 'repository',
      repository,
      sha: 'a'.repeat(40),
      path: '/Users/customer/repo/src/payments.ts',
    }).success).toBe(false);
    expect(RepositoryEvidenceReferenceSchema.safeParse({
      kind: 'repository',
      repository,
      sha: 'a'.repeat(40),
      path: 'src/payments.ts',
      sourceBody: 'secret source',
    }).success).toBe(false);
  });

  it('does not allow local checkout paths or project scope in repository mappings', () => {
    expect(RepositoryMappingInputSchema.safeParse({
      repository: repositoryLocator,
      mappingKey: 'payments',
    }).success).toBe(true);
    expect(RepositoryMappingInputSchema.safeParse({
      repository: repositoryLocator,
      mappingKey: 'payments',
      localPath: '/Users/customer/workspace/payments',
    }).success).toBe(false);
    expect(RepositoryMappingInputSchema.safeParse({
      projectId: 'project-1',
      repository: repositoryLocator,
      mappingKey: 'payments',
    }).success).toBe(false);
  });

  it('keeps durable jobs lease-free and fences every mutation envelope', () => {
    const payload = {
      primitive: 'collaborative_edit' as const,
      sessionId: 'session-1',
      stage: 'business_refinement' as const,
    };
    expect(AgentJobPayloadSchema.safeParse(payload).success).toBe(true);
    expect(AgentJobPayloadSchema.safeParse({ ...payload, jobId: 'job-1' }).success).toBe(false);
    expect(AgentJobPayloadSchema.safeParse({ ...payload, lease: { ownerId: 'runner', fencingToken: 'fence', expiresAt: timestamp } }).success).toBe(false);

    const lease = { ownerId: 'runner-1', fencingToken: 'fence-1', expiresAt: timestamp };
    const questionResult = {
      kind: 'question' as const,
      question: {
        prompt: 'Which payment providers?',
        rationale: 'The source context is ambiguous.',
        evidence: [],
      },
    };
    expect(AgentJobResultSchema.safeParse(questionResult).success).toBe(true);
    expect(AgentJobResultSchema.safeParse({ ...questionResult, jobId: 'job-1' }).success).toBe(false);
    expect(AgentJobCompleteInputSchema.safeParse({ lease, result: questionResult }).success).toBe(true);
    expect(AgentJobHeartbeatInputSchema.safeParse({ lease, extendBySeconds: 120 }).success).toBe(true);
    expect(AgentJobFailInputSchema.safeParse({ lease, error: 'runner failed', retryable: true }).success).toBe(true);
    expect(AgentJobCompleteInputSchema.safeParse({ result: questionResult }).success).toBe(false);
  });

  it('delivers read-through context with N repositories and Confluence bodies only ephemerally', () => {
    const context = AgentJobClaimContextSchema.safeParse({
      jiraIssue: jiraSnapshot,
      conversation: [],
      repositories: [{ repository, mappingKey: 'payments' }],
      confluenceInputs: [{
        reference: {
          kind: 'confluence',
          pageId: 'page-1',
          pageVersion: '7',
          pageUrl: 'https://acme.atlassian.net/wiki/spaces/APP/pages/1',
        },
        title: 'Payments guidance',
        body: 'The payment flow must be idempotent.',
      }],
      evidence: [],
    });
    expect(context.success).toBe(true);
    expect(AgentJobClaimContextSchema.safeParse({
      jiraIssue: jiraSnapshot,
      conversation: [],
      repositories: [{ repository, mappingKey: 'payments', localPath: '/secret' }],
      confluenceInputs: [],
      evidence: [],
    }).success).toBe(false);
    expect(AgentJobClaimContextSchema.safeParse({
      jiraIssue: jiraSnapshot,
      conversation: [],
      repositories: [{ repository, mappingKey: 'payments' }],
      confluenceInputs: [{
        reference: {
          kind: 'confluence',
          pageId: 'page-1',
          pageVersion: '7',
          pageUrl: 'https://acme.atlassian.net/wiki/spaces/APP/pages/1',
        },
        title: 'Payments guidance',
        body: 'ok',
        localPath: '/secret',
      }],
      evidence: [],
    }).success).toBe(false);
  });

  it('supports runner pairing and multi-repository execution deliveries', () => {
    expect(RunnerPairingCreateInputSchema.safeParse({ name: 'Customer runner' }).success).toBe(true);
    expect(RunnerPairingCreateInputSchema.safeParse({
      name: 'Customer runner',
      projectId: 'project-1',
    }).success).toBe(false);
    expect(RunnerPairingExchangeInputSchema.safeParse({
      pairingCode: 'PAIR-123',
      runnerKey: 'runner-key',
      name: 'Customer runner',
      runnerVersion: '1.0.0',
      protocolVersion: 'product-reset/1',
      capabilities: [{ kind: 'execution', stages: ['implementation'] }],
    }).success).toBe(true);
    expect(RunnerPairingExchangeInputSchema.safeParse({
      pairingCode: 'PAIR-123',
      runnerKey: 'runner-key',
      name: 'Customer runner',
      runnerVersion: '1.0.0',
      protocolVersion: 'product-reset/1',
      capabilities: [{ kind: 'execution', stages: ['implementation'] }],
      modelApiKey: 'do-not-cross-boundary',
      localPath: '/customer/repo',
    }).success).toBe(false);

    const delivery = {
      repository,
      commit: { branch: 'agentboard/APP-1', sha: 'a'.repeat(40), baseBranch: 'main' },
      evidence: [],
    };
    expect(ExecutionCompletedResultSchema.safeParse({
      kind: 'execution_completed',
      deliveries: [delivery, { ...delivery, repository: { ...repository, repositoryId: 'repo-456', name: 'web', fullName: 'acme/web' } }],
    }).success).toBe(true);
    expect(ExecutionCompletedResultSchema.safeParse({
      kind: 'execution_completed',
      deliveries: [{
        ...delivery,
        evidence: [{
          kind: 'repository',
          repository: { ...repository, repositoryId: 'repo-other', name: 'other', fullName: 'acme/other' },
          sha: 'b'.repeat(40),
          path: 'src/other.ts',
        }],
      }],
    }).success).toBe(false);
  });
});
