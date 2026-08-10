import { describe, expect, it } from 'vitest';
import type {
  AgentJob,
  AgentJobLease,
  ClaimedAgentJob,
  CollaborativeEditSession,
  ConversationTurn,
  JiraIssueIdentity,
  JiraIssuePatch,
  JiraRevision,
  JiraIssueSnapshot,
  NewAgentJob,
} from '../domain/types.js';
import {
  approveProposal,
  answerQuestion,
  claimAgentJob,
  completeAgentJob,
  markPublishCompleted,
  markPublishFailed,
  retryPublish,
  startCollaborativeEdit,
} from './useCases.js';
import type {
  AgentJobQueue,
  ClaimAgentJobInput,
  CollaborativeEditPorts,
  CollaborativeEditSessionRepository,
  CollaborativeEditTransaction,
  CollaborativeEditUnitOfWork,
  CompleteAgentJobInput,
  CompleteAgentJobQueueResult,
  ConversationRepository,
  EnqueueAgentJobResult,
  JiraIssueReader,
  JiraWorkItemRepository,
  JiraWorkspaceLinkOutbox,
  JiraUpdateOutbox,
  JiraUpdateRequest,
  WorkspaceUrlFactory,
} from './ports.js';

const jiraIssue: JiraIssueIdentity = {
  provider: 'jira',
  siteUrl: 'https://acme.atlassian.net',
  projectKey: 'APP',
  issueKey: 'APP-1',
  issueId: '100',
};
const jiraLocator = {
  provider: 'jira' as const,
  siteUrl: jiraIssue.siteUrl,
  projectKey: jiraIssue.projectKey,
  issueKey: jiraIssue.issueKey,
};
const initialRevision: JiraRevision = { revision: '1', hash: 'hash-1' };

function issueSnapshot(revision: JiraRevision = initialRevision): JiraIssueSnapshot {
  return {
    identity: jiraIssue,
    revision,
    fields: {
      summary: 'Original issue',
      description: null,
      labels: [],
      customFields: {},
    },
  };
}

class FakeClock {
  current = new Date('2026-08-10T10:00:00.000Z');
  now(): Date { return new Date(this.current); }
  advance(milliseconds: number): void { this.current = new Date(this.current.getTime() + milliseconds); }
}

class FakeIds {
  private sequence = 0;
  next(): string { this.sequence += 1; return `id-${this.sequence}`; }
}

class MemorySessions implements CollaborativeEditSessionRepository {
  readonly values = new Map<string, CollaborativeEditSession>();
  conflictOnNextInsert = false;

  async getById(input: { projectId: string; sessionId: string }): Promise<CollaborativeEditSession | null> {
    const session = this.values.get(input.sessionId);
    return session?.projectId === input.projectId ? session : null;
  }

  async findByStartIdempotencyKey(input: {
    projectId: string;
    issueId: string;
    stage: 'business_refinement' | 'technical_resolution';
    idempotencyKey: string;
  }): Promise<CollaborativeEditSession | null> {
    return [...this.values.values()].find(session =>
      session.projectId === input.projectId &&
      session.jiraIssue.issueId === input.issueId &&
      session.stage === input.stage &&
      session.startIdempotencyKey === input.idempotencyKey) ?? null;
  }

  async insert(session: CollaborativeEditSession): Promise<'inserted' | 'already_exists'> {
    if (this.conflictOnNextInsert) {
      this.conflictOnNextInsert = false;
      const concurrent = { ...session, id: 'concurrent-session' };
      this.values.set(concurrent.id, concurrent);
      return 'already_exists';
    }
    const existing = await this.findByStartIdempotencyKey({
      projectId: session.projectId,
      issueId: session.jiraIssue.issueId,
      stage: session.stage,
      idempotencyKey: session.startIdempotencyKey,
    });
    if (existing) return 'already_exists';
    this.values.set(session.id, session);
    return 'inserted';
  }

  async save(session: CollaborativeEditSession): Promise<void> {
    this.values.set(session.id, session);
  }
}

class MemoryConversations implements ConversationRepository {
  readonly values = new Map<string, ConversationTurn[]>();
  readonly projectBySession = new Map<string, string>();

  async listTurns(input: { projectId: string; sessionId: string }): Promise<readonly ConversationTurn[]> {
    if (this.projectBySession.get(input.sessionId) !== input.projectId) return [];
    return [...(this.values.get(input.sessionId) ?? [])];
  }

  async findTurnByIdempotencyKey(input: { projectId: string; sessionId: string; idempotencyKey: string }): Promise<ConversationTurn | null> {
    if (this.projectBySession.get(input.sessionId) !== input.projectId) return null;
    return (this.values.get(input.sessionId) ?? []).find(turn => turn.idempotencyKey === input.idempotencyKey) ?? null;
  }

  async appendTurn(input: { projectId: string; turn: ConversationTurn }): Promise<void> {
    const turn = input.turn;
    const existingProject = this.projectBySession.get(turn.sessionId);
    if (existingProject !== undefined && existingProject !== input.projectId) {
      throw new Error(`Conversation session '${turn.sessionId}' belongs to another project`);
    }
    this.projectBySession.set(turn.sessionId, input.projectId);
    const turns = this.values.get(turn.sessionId) ?? [];
    turns.push(turn);
    this.values.set(turn.sessionId, turns);
  }
}

class MemoryJobs implements AgentJobQueue {
  readonly values = new Map<string, AgentJob>();
  readonly idempotencyKeys = new Map<string, string>();
  readonly leases = new Map<string, AgentJobLease>();
  failEnqueue = false;
  private fence = 0;

  async enqueue(input: NewAgentJob): Promise<EnqueueAgentJobResult> {
    if (this.failEnqueue) throw new Error('agent queue unavailable');
    const existingId = this.idempotencyKeys.get(input.idempotencyKey);
    const existing = existingId === undefined ? undefined : this.values.get(existingId);
    if (existing) return { kind: 'already_enqueued', job: existing };
    const job: AgentJob = {
      ...input,
      status: 'queued',
      payload: input.payload,
      attempts: 0,
      result: null,
      updatedAt: input.createdAt,
    };
    this.values.set(job.id, job);
    this.idempotencyKeys.set(input.idempotencyKey, job.id);
    return { kind: 'enqueued', job };
  }

  async claimNext(input: ClaimAgentJobInput): Promise<ClaimedAgentJob | null> {
    const candidate = [...this.values.values()].find(job => {
      if (job.projectId !== input.projectId) return false;
      if (job.payload.primitive !== input.primitive) return false;
      if (job.status === 'queued') return true;
      const lease = this.leases.get(job.id);
      return job.status === 'running' && lease !== undefined &&
        new Date(lease.expiresAt) <= input.now;
    });
    if (!candidate) return null;
    this.fence += 1;
    const lease: AgentJobLease = {
      ownerId: input.ownerId,
      fencingToken: `fence-${this.fence}`,
      expiresAt: new Date(input.now.getTime() + input.leaseDurationMs).toISOString(),
    };
    const job: AgentJob = {
      ...candidate,
      status: 'running',
      attempts: candidate.attempts + 1,
      updatedAt: input.now,
    };
    this.values.set(job.id, job);
    this.leases.set(job.id, lease);
    return { job, lease };
  }

  async complete(input: CompleteAgentJobInput): Promise<CompleteAgentJobQueueResult> {
    const current = this.values.get(input.jobId);
    if (!current) return { kind: 'not_found' };
    if (current.status === 'succeeded') return { kind: 'already_succeeded', job: current };
    const currentLease = this.leases.get(current.id);
    if (current.status !== 'running' ||
        currentLease?.ownerId !== input.lease.ownerId ||
        currentLease.fencingToken !== input.lease.fencingToken ||
        new Date(currentLease.expiresAt) <= input.completedAt) {
      return { kind: 'stale_fence', job: current };
    }
    const succeeded: AgentJob = {
      ...current,
      status: 'succeeded',
      result: input.result,
      updatedAt: input.completedAt,
    };
    this.values.set(succeeded.id, succeeded);
    this.leases.delete(succeeded.id);
    return { kind: 'succeeded', job: succeeded };
  }
}

class MemoryOutbox implements JiraUpdateOutbox {
  readonly values = new Map<string, JiraUpdateRequest & { jobId: string }>();
  private sequence = 0;

  async enqueue(input: JiraUpdateRequest): Promise<{ kind: 'enqueued' | 'already_enqueued'; jobId: string }> {
    const existing = this.values.get(input.idempotencyKey);
    if (existing) return { kind: 'already_enqueued', jobId: existing.jobId };
    this.sequence += 1;
    const jobId = `publish-${this.sequence}`;
    this.values.set(input.idempotencyKey, { ...input, jobId });
    return { kind: 'enqueued', jobId };
  }

  async retry(input: {
    projectId: string;
    integrationId: string;
    sessionId: string;
    publicationJobId: string;
    idempotencyKey: string;
    jiraIssue: JiraIssueIdentity;
    expectedBaseRevision: JiraRevision;
    patch: JiraIssuePatch;
  }): Promise<{ kind: 'retried' | 'already_pending'; jobId: string }> {
    const existing = [...this.values.values()].find(value => value.jobId === input.publicationJobId);
    if (!existing) throw new Error(`publication '${input.publicationJobId}' was not found`);
    if (existing.projectId !== input.projectId || existing.sessionId !== input.sessionId ||
        existing.idempotencyKey !== input.idempotencyKey) {
      throw new Error('publication ownership mismatch');
    }
    return { kind: 'retried', jobId: existing.jobId };
  }
}

class MemoryWorkItems implements JiraWorkItemRepository {
  readonly snapshots: Array<{ projectId: string; integrationId: string; snapshot: JiraIssueSnapshot }> = [];
  readonly published: Array<{ projectId: string; integrationId: string; identity: JiraIssueIdentity; revision: JiraRevision }> = [];

  async recordSnapshot(input: { projectId: string; integrationId: string; snapshot: JiraIssueSnapshot }): Promise<void> {
    this.snapshots.push(input);
  }

  async recordPublishedRevision(input: { projectId: string; integrationId: string; identity: JiraIssueIdentity; revision: JiraRevision }): Promise<void> {
    this.published.push(input);
  }
}

class MemoryWorkspaceLinks implements JiraWorkspaceLinkOutbox {
  readonly values = new Map<string, { jobId: string; projectId: string; integrationId: string; sessionId: string; workspaceUrl: string }>();
  private sequence = 0;

  async enqueue(input: { idempotencyKey: string; projectId: string; integrationId: string; sessionId: string; jiraIssue: JiraIssueIdentity; workspaceUrl: string; requestedAt: Date }): Promise<{ kind: 'enqueued' | 'already_enqueued'; jobId: string }> {
    const existing = this.values.get(input.idempotencyKey);
    if (existing) return { kind: 'already_enqueued', jobId: existing.jobId };
    this.sequence += 1;
    const jobId = `workspace-link-${this.sequence}`;
    this.values.set(input.idempotencyKey, {
      jobId,
      projectId: input.projectId,
      integrationId: input.integrationId,
      sessionId: input.sessionId,
      workspaceUrl: input.workspaceUrl,
    });
    return { kind: 'enqueued', jobId };
  }
}

class FakeWorkspaceUrls implements WorkspaceUrlFactory {
  create(input: { projectId: string; sessionId: string }): string {
    return `https://agentboard.local/projects/${input.projectId}/collaborative-edits/${input.sessionId}`;
  }
}

class MemoryUow implements CollaborativeEditUnitOfWork {
  committed = 0;
  rolledBack = 0;

  constructor(
    readonly tx: CollaborativeEditTransaction,
    private readonly sessions: MemorySessions,
    private readonly conversations: MemoryConversations,
    private readonly jobs: MemoryJobs,
    private readonly workItems: MemoryWorkItems,
    private readonly outbox: MemoryOutbox,
    private readonly workspaceLinks: MemoryWorkspaceLinks,
  ) {}

  async run<T>(work: (transaction: CollaborativeEditTransaction) => Promise<T>): Promise<T> {
    const sessionSnapshot = new Map(this.sessions.values);
    const conversationSnapshot = new Map<string, ConversationTurn[]>(
      [...this.conversations.values].map(([sessionId, turns]) => [sessionId, [...turns]]),
    );
    const conversationProjectsSnapshot = new Map(this.conversations.projectBySession);
    const jobsSnapshot = new Map(this.jobs.values);
    const jobIdempotencySnapshot = new Map(this.jobs.idempotencyKeys);
    const leasesSnapshot = new Map(this.jobs.leases);
    const outboxSnapshot = new Map(this.outbox.values);
    const workItemSnapshots = [...this.workItems.snapshots];
    const workItemPublished = [...this.workItems.published];
    const workspaceLinksSnapshot = new Map(this.workspaceLinks.values);
    try {
      const value = await work(this.tx);
      this.committed += 1;
      return value;
    } catch (error) {
      this.sessions.values.clear();
      for (const [id, value] of sessionSnapshot) this.sessions.values.set(id, value);
      this.conversations.values.clear();
      for (const [id, value] of conversationSnapshot) this.conversations.values.set(id, value);
      this.conversations.projectBySession.clear();
      for (const [id, value] of conversationProjectsSnapshot) this.conversations.projectBySession.set(id, value);
      this.jobs.values.clear();
      for (const [id, value] of jobsSnapshot) this.jobs.values.set(id, value);
      this.jobs.idempotencyKeys.clear();
      for (const [key, value] of jobIdempotencySnapshot) this.jobs.idempotencyKeys.set(key, value);
      this.jobs.leases.clear();
      for (const [id, value] of leasesSnapshot) this.jobs.leases.set(id, value);
      this.outbox.values.clear();
      for (const [id, value] of outboxSnapshot) this.outbox.values.set(id, value);
      this.workItems.snapshots.splice(0, this.workItems.snapshots.length, ...workItemSnapshots);
      this.workItems.published.splice(0, this.workItems.published.length, ...workItemPublished);
      this.workspaceLinks.values.clear();
      for (const [id, value] of workspaceLinksSnapshot) this.workspaceLinks.values.set(id, value);
      this.rolledBack += 1;
      throw error;
    }
  }
}

class FakeJira implements JiraIssueReader {
  snapshot: JiraIssueSnapshot = issueSnapshot();
  reads = 0;

  async readIssue(input: { projectId: string; locator: typeof jiraLocator }): Promise<{ integrationId: string; snapshot: JiraIssueSnapshot }> {
    this.reads += 1;
    return { integrationId: 'jira-integration-1', snapshot: this.snapshot };
  }

  setRevision(revision: JiraRevision): void {
    this.snapshot = issueSnapshot(revision);
  }
}

function setup() {
  const clock = new FakeClock();
  const sessions = new MemorySessions();
  const conversations = new MemoryConversations();
  const jobs = new MemoryJobs();
  const jiraWorkItems = new MemoryWorkItems();
  const jiraUpdates = new MemoryOutbox();
  const workspaceLinks = new MemoryWorkspaceLinks();
  const jira = new FakeJira();
  const transaction: CollaborativeEditTransaction = { sessions, conversations, jobs, jiraWorkItems, jiraUpdates, workspaceLinks };
  const uow = new MemoryUow(transaction, sessions, conversations, jobs, jiraWorkItems, jiraUpdates, workspaceLinks);
  const ports: CollaborativeEditPorts = {
    unitOfWork: uow,
    jira,
    clock,
    ids: new FakeIds(),
    workspaceUrls: new FakeWorkspaceUrls(),
  };
  return { ports, clock, sessions, conversations, jobs, jira, jiraWorkItems, jiraUpdates, workspaceLinks, uow };
}

function questionResult(job: AgentJob) {
  return {
    kind: 'question' as const,
    question: {
      prompt: 'Which user role owns this workflow?',
      rationale: 'Confluence and the repository do not decide this.',
      evidence: [],
    },
  };
}

function proposalResult(job: AgentJob, patch: JiraIssuePatch = { summary: 'Refined issue' }) {
  return {
    kind: 'proposal' as const,
    baseRevision: initialRevision,
    patch,
    evidence: [],
  };
}

async function startAndClaim() {
  const state = setup();
  const started = await startCollaborativeEdit(state.ports, {
    projectId: 'project-1',
    createdBy: 'alice',
    jiraIssue: jiraLocator,
    stage: 'business_refinement',
    idempotencyKey: 'start-1',
  });
  expect(started.ok).toBe(true);
  if (!started.ok) throw new Error(started.error.message);
  const claimed = await claimAgentJob(state.ports, {
    projectId: 'project-1',
    ownerId: 'runner-1',
    leaseDurationMs: 60_000,
  });
  expect(claimed.ok).toBe(true);
  if (!claimed.ok || claimed.value.kind !== 'claimed') throw new Error('job was not claimed');
  return { ...state, started: started.value, claimed: claimed.value };
}

describe('CollaborativeEdit application policy', () => {
  it('starts idempotently and moves queued to agent_working only on claim', async () => {
    const state = setup();
    const first = await startCollaborativeEdit(state.ports, {
      projectId: 'project-1', createdBy: 'alice', jiraIssue: jiraLocator, stage: 'business_refinement', idempotencyKey: 'start-1',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.kind).toBe('started');
    expect(first.value.session.status).toBe('queued');
    expect(first.value.workspaceUrl).toContain(first.value.session.id);
    expect(first.value.workspaceLinkEnqueue).toBe('enqueued');
    expect(state.workspaceLinks.values).toHaveLength(1);
    expect(state.jiraWorkItems.snapshots).toHaveLength(1);
    expect(state.jiraWorkItems.snapshots[0]?.integrationId).toBe('jira-integration-1');
    expect(first.value.session.jiraIntegrationId).toBe('jira-integration-1');
    const link = [...state.workspaceLinks.values.values()][0]!;
    expect(link.sessionId).toBe(first.value.session.id);
    expect(link.projectId).toBe('project-1');
    expect(link.integrationId).toBe('jira-integration-1');
    expect(link.workspaceUrl).toBe(first.value.workspaceUrl);
    const duplicate = await startCollaborativeEdit(state.ports, {
      projectId: 'project-1', createdBy: 'alice', jiraIssue: jiraLocator, stage: 'business_refinement', idempotencyKey: 'start-1',
    });
    expect(duplicate).toEqual({
      ok: true,
      value: {
        kind: 'already_started',
        session: first.value.session,
        job: null,
        jobEnqueue: null,
        workspaceUrl: first.value.workspaceUrl,
        workspaceLinkJobId: null,
        workspaceLinkEnqueue: null,
      },
    });
    expect(state.workspaceLinks.values).toHaveLength(1);
    expect(state.jira.reads).toBe(2);
    const claimed = await claimAgentJob(state.ports, { projectId: 'project-1', ownerId: 'runner-1', leaseDurationMs: 60_000 });
    expect(claimed.ok && claimed.value.kind === 'claimed' && claimed.value.session.status === 'agent_working').toBe(true);
  });

  it('resolves Jira before replay and never replays a session for a different locator', async () => {
    const state = setup();
    const first = await startCollaborativeEdit(state.ports, {
      projectId: 'project-1', createdBy: 'alice', jiraIssue: jiraLocator,
      stage: 'business_refinement', idempotencyKey: 'shared-key',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    state.jira.snapshot = {
      ...state.jira.snapshot,
      identity: { ...jiraIssue, issueKey: 'APP-2', issueId: '200' },
    };
    const second = await startCollaborativeEdit(state.ports, {
      projectId: 'project-1', createdBy: 'alice',
      jiraIssue: { ...jiraLocator, issueKey: 'APP-2' },
      stage: 'business_refinement', idempotencyKey: 'shared-key',
    });

    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.value.kind).toBe('started');
      expect(second.value.session.id).not.toBe(first.value.session.id);
      expect(second.value.session.jiraIssue.issueId).toBe('200');
    }
    expect(state.jira.reads).toBe(2);
  });

  it('uses atomic session insertion when a concurrent start wins the idempotency race', async () => {
    const state = setup();
    state.sessions.conflictOnNextInsert = true;
    const started = await startCollaborativeEdit(state.ports, {
      projectId: 'project-1', createdBy: 'alice', jiraIssue: jiraLocator, stage: 'business_refinement', idempotencyKey: 'concurrent-start',
    });

    expect(started.ok && started.value.kind === 'already_started').toBe(true);
    if (!started.ok || started.value.kind !== 'already_started') return;
    expect(started.value.session.id).toBe('concurrent-session');
    expect(state.jobs.values).toHaveLength(0);
    expect(state.workspaceLinks.values).toHaveLength(0);
  });

  it('rolls back the workspace link when the first agent job cannot be enqueued', async () => {
    const state = setup();
    state.jobs.failEnqueue = true;

    await expect(startCollaborativeEdit(state.ports, {
      projectId: 'project-1',
      createdBy: 'alice',
      jiraIssue: jiraLocator,
      stage: 'business_refinement',
      idempotencyKey: 'start-rollback',
    })).rejects.toThrow('agent queue unavailable');

    expect(state.sessions.values).toHaveLength(0);
    expect(state.jiraWorkItems.snapshots).toHaveLength(0);
    expect(state.jobs.values).toHaveLength(0);
    expect(state.workspaceLinks.values).toHaveLength(0);
    expect(state.uow.rolledBack).toBe(1);
  });

  it('claims only collaborative-edit jobs and leaves execution jobs untouched', async () => {
    const state = setup();
    await state.jobs.enqueue({
      id: 'execution-job-1',
      projectId: 'project-1',
      payload: { primitive: 'execution', sessionId: 'execution-session-1', stage: 'implementation' },
      idempotencyKey: 'execution-1',
      createdAt: state.clock.now(),
    });

    const claimed = await claimAgentJob(state.ports, {
      projectId: 'project-1',
      ownerId: 'runner-1',
      leaseDurationMs: 60_000,
    });

    expect(claimed).toEqual({ ok: true, value: { kind: 'empty' } });
    expect(state.jobs.values.get('execution-job-1')?.status).toBe('queued');
  });

  it('rejects stale fencing tokens and leaves the job running', async () => {
    const state = await startAndClaim();
    const firstLease = state.claimed.lease;
    state.clock.advance(61_000);
    const reclaimed = await claimAgentJob(state.ports, { projectId: 'project-1', ownerId: 'runner-2', leaseDurationMs: 60_000 });
    expect(reclaimed.ok && reclaimed.value.kind === 'claimed').toBe(true);
    const stale = await completeAgentJob(state.ports, {
      projectId: 'project-1',
      jobId: state.claimed.job.id,
      lease: firstLease,
      result: proposalResult(state.claimed.job, { summary: 'should be rejected' }),
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe('stale_fence');
    expect(state.jobs.values.get(state.claimed.job.id)?.status).toBe('running');
  });

  it('records one question, answers it once, and schedules exactly one continuation job', async () => {
    const state = await startAndClaim();
    const completed = await completeAgentJob(state.ports, {
      projectId: 'project-1',
      jobId: state.claimed.job.id,
      lease: state.claimed.lease,
      result: questionResult(state.claimed.job),
    });
    expect(completed.ok && completed.value.kind === 'question_recorded').toBe(true);
    if (!completed.ok || completed.value.kind !== 'question_recorded') return;
    expect(completed.value.session.status).toBe('needs_human');
    const recordedQuestion = completed.value.turn;
    const completedReplay = await completeAgentJob(state.ports, {
      projectId: 'project-1',
      jobId: state.claimed.job.id,
      lease: state.claimed.lease,
      result: questionResult(state.claimed.job),
    });
    expect(completedReplay.ok && completedReplay.value.kind === 'already_succeeded').toBe(true);
    const changedCompletionReplay = await completeAgentJob(state.ports, {
      projectId: 'project-1',
      jobId: state.claimed.job.id,
      lease: state.claimed.lease,
      result: {
        kind: 'question',
        question: {
          prompt: 'A different question',
          rationale: 'A different rationale',
          evidence: [],
        },
      },
    });
    expect(changedCompletionReplay.ok).toBe(false);
    if (!changedCompletionReplay.ok) {
      expect(changedCompletionReplay.error.code).toBe('idempotency_conflict');
      if (changedCompletionReplay.error.code === 'idempotency_conflict') {
        expect(changedCompletionReplay.error.idempotencyKey).toBe(state.claimed.job.id);
      }
    }
    expect(await state.uow.run(tx => tx.conversations.listTurns({
      projectId: 'project-2',
      sessionId: completed.value.session.id,
    }))).toHaveLength(0);
    expect(await state.uow.run(tx => tx.conversations.findTurnByIdempotencyKey({
      projectId: 'project-2',
      sessionId: completed.value.session.id,
      idempotencyKey: recordedQuestion.idempotencyKey,
    }))).toBeNull();
    const answered = await answerQuestion(state.ports, {
      projectId: 'project-1',
      sessionId: completed.value.session.id,
      questionId: completed.value.turn.id,
      answer: 'The operations manager owns it.',
      author: 'alice',
      idempotencyKey: 'answer-1',
    });
    expect(answered.ok && answered.value.kind === 'answered').toBe(true);
    if (!answered.ok || answered.value.kind !== 'answered') return;
    expect(answered.value.session.status).toBe('agent_working');
    expect(state.conversations.values.get(completed.value.session.id)).toHaveLength(2);
    expect(state.jobs.values).toHaveLength(2);
    const duplicate = await answerQuestion(state.ports, {
      projectId: 'project-1',
      sessionId: completed.value.session.id,
      questionId: completed.value.turn.id,
      answer: 'The operations manager owns it.',
      author: 'alice',
      idempotencyKey: 'answer-1',
    });
    expect(duplicate.ok && duplicate.value.kind === 'already_answered').toBe(true);
    expect(state.conversations.values.get(completed.value.session.id)).toHaveLength(2);
    expect(state.jobs.values).toHaveLength(2);
    const changedReplay = await answerQuestion(state.ports, {
      projectId: 'project-1',
      sessionId: completed.value.session.id,
      questionId: completed.value.turn.id,
      answer: 'A different answer',
      author: 'alice',
      idempotencyKey: 'answer-1',
    });
    expect(changedReplay.ok).toBe(false);
    if (!changedReplay.ok) expect(changedReplay.error.code).toBe('idempotency_conflict');
  });

  it('rejects a proposal based on the wrong Jira revision', async () => {
    const state = await startAndClaim();
    const wrongRevision = { ...proposalResult(state.claimed.job), baseRevision: { revision: '0', hash: 'old' } };
    const completed = await completeAgentJob(state.ports, {
      projectId: 'project-1',
      jobId: state.claimed.job.id,
      lease: state.claimed.lease,
      result: wrongRevision,
    });
    expect(completed.ok).toBe(false);
    if (!completed.ok) expect(completed.error.code).toBe('base_revision_conflict');
    expect(state.jobs.values.get(state.claimed.job.id)?.status).toBe('running');
    expect(state.sessions.values.get(state.claimed.session.id)?.status).toBe('agent_working');
    expect(state.conversations.values.get(state.claimed.session.id) ?? []).toHaveLength(0);
    expect(state.uow.rolledBack).toBeGreaterThan(0);
  });

  it('does not silently overwrite a Jira drift and keeps the proposal for review', async () => {
    const state = await startAndClaim();
    const completed = await completeAgentJob(state.ports, {
      projectId: 'project-1',
      jobId: state.claimed.job.id,
      lease: state.claimed.lease,
      result: proposalResult(state.claimed.job),
    });
    expect(completed.ok && completed.value.kind === 'proposal_recorded').toBe(true);
    if (!completed.ok || completed.value.kind !== 'proposal_recorded') return;
    state.jira.setRevision({ revision: '2', hash: 'hash-2' });
    const approval = await approveProposal(state.ports, {
      projectId: 'project-1',
      sessionId: completed.value.session.id,
      proposalId: completed.value.session.proposalId!,
      expectedRevision: initialRevision,
      idempotencyKey: 'publish-1',
    });
    expect(approval.ok).toBe(false);
    if (!approval.ok) {
      expect(approval.error.code).toBe('base_revision_conflict');
      if (approval.error.code === 'base_revision_conflict') {
        expect(approval.error.expected).toEqual(initialRevision);
        expect(approval.error.actual).toEqual({ revision: '2', hash: 'hash-2' });
      }
    }
    expect(state.sessions.values.get(completed.value.session.id)?.status).toBe('draft_ready');
    expect(state.sessions.values.get(completed.value.session.id)?.pendingPatch).toEqual({ summary: 'Refined issue' });
    expect(state.jiraUpdates.values).toHaveLength(0);
  });

  it('enqueues one idempotent Jira update and clears proposal fields only after verified publish', async () => {
    const state = await startAndClaim();
    const completed = await completeAgentJob(state.ports, {
      projectId: 'project-1',
      jobId: state.claimed.job.id,
      lease: state.claimed.lease,
      result: proposalResult(state.claimed.job, { summary: 'Refined issue', labels: ['ready'] }),
    });
    expect(completed.ok && completed.value.kind === 'proposal_recorded').toBe(true);
    if (!completed.ok || completed.value.kind !== 'proposal_recorded') return;
    const approvalInput = {
      projectId: 'project-1',
      sessionId: completed.value.session.id,
      proposalId: completed.value.session.proposalId!,
      expectedRevision: initialRevision,
      idempotencyKey: 'publish-1',
    };
    const approval = await approveProposal(state.ports, approvalInput);
    expect(approval.ok && approval.value.kind === 'publishing').toBe(true);
    if (!approval.ok || approval.value.kind !== 'publishing') return;
    expect(state.jiraUpdates.values).toHaveLength(1);
    const request = [...state.jiraUpdates.values.values()][0]!;
    expect(request.expectedBaseRevision).toEqual(initialRevision);
    expect(request.integrationId).toBe('jira-integration-1');
    const duplicateApproval = await approveProposal(state.ports, approvalInput);
    expect(duplicateApproval).toEqual({ ok: true, value: { kind: 'already_publishing', session: approval.value.session } });
    expect(state.jiraUpdates.values).toHaveLength(1);
    const changedWhilePublishing = await approveProposal(state.ports, {
      ...approvalInput,
      idempotencyKey: 'publish-other',
    });
    expect(changedWhilePublishing.ok).toBe(false);
    if (!changedWhilePublishing.ok) expect(changedWhilePublishing.error.code).toBe('idempotency_conflict');

    const readsBeforeCompletion = state.jira.reads;
    state.jira.setRevision({ revision: '99', hash: 'hash-99' });
    const published = await markPublishCompleted(state.ports, {
      projectId: 'project-1',
      sessionId: completed.value.session.id,
      publicationJobId: approval.value.publicationJobId,
      publishedRevision: { revision: '2', hash: 'hash-2' },
    });
    expect(published.ok && published.value.kind === 'completed').toBe(true);
    if (!published.ok || published.value.kind !== 'completed') return;
    expect(published.value.session.status).toBe('completed');
    expect(published.value.session.pendingPatch).toBeNull();
    expect(published.value.session.proposalId).toBeNull();
    expect(published.value.session.proposedAgainst).toBeNull();
    expect(published.value.session.publication).toBeNull();
    expect(state.jira.reads).toBe(readsBeforeCompletion);
    expect(published.value.session.baseJiraRevision).toEqual({ revision: '2', hash: 'hash-2' });
    expect(state.jiraWorkItems.published).toHaveLength(1);
    expect(state.jiraWorkItems.published[0]?.revision).toEqual({ revision: '2', hash: 'hash-2' });
    const duplicatePublish = await markPublishCompleted(state.ports, {
      projectId: 'project-1',
      sessionId: completed.value.session.id,
      publicationJobId: approval.value.publicationJobId,
      publishedRevision: { revision: '2', hash: 'hash-2' },
    });
    expect(duplicatePublish).toEqual({ ok: true, value: { kind: 'already_completed', session: published.value.session } });
    const changedPublishedRevision = await markPublishCompleted(state.ports, {
      projectId: 'project-1',
      sessionId: completed.value.session.id,
      publicationJobId: approval.value.publicationJobId,
      publishedRevision: { revision: '3', hash: 'hash-3' },
    });
    expect(changedPublishedRevision.ok).toBe(false);
    if (!changedPublishedRevision.ok) expect(changedPublishedRevision.error.code).toBe('base_revision_conflict');

    const differentProposal = await approveProposal(state.ports, {
      ...approvalInput,
      proposalId: 'proposal-other',
    });
    expect(differentProposal.ok).toBe(false);
    if (!differentProposal.ok) expect(differentProposal.error.code).toBe('proposal_mismatch');
    const differentRevision = await approveProposal(state.ports, {
      ...approvalInput,
      expectedRevision: { revision: '0', hash: 'old' },
    });
    expect(differentRevision.ok).toBe(false);
    if (!differentRevision.ok) expect(differentRevision.error.code).toBe('base_revision_conflict');
    const differentKey = await approveProposal(state.ports, {
      ...approvalInput,
      idempotencyKey: 'publish-other',
    });
    expect(differentKey.ok).toBe(false);
    if (!differentKey.ok) expect(differentKey.error.code).toBe('idempotency_conflict');
  });

  it('keeps a failed publish retryable and never clears proposal fields', async () => {
    const state = await startAndClaim();
    const completed = await completeAgentJob(state.ports, {
      projectId: 'project-1',
      jobId: state.claimed.job.id,
      lease: state.claimed.lease,
      result: proposalResult(state.claimed.job, {
        description: { version: 1, type: 'doc', content: [] },
      }),
    });
    if (!completed.ok || completed.value.kind !== 'proposal_recorded') return;
    const approval = await approveProposal(state.ports, {
      projectId: 'project-1',
      sessionId: completed.value.session.id,
      proposalId: completed.value.session.proposalId!,
      expectedRevision: initialRevision,
      idempotencyKey: 'publish-1',
    });
    if (!approval.ok || approval.value.kind !== 'publishing') return;
    const failed = await markPublishFailed(state.ports, {
      projectId: 'project-1',
      sessionId: completed.value.session.id,
      publicationJobId: approval.value.publicationJobId,
      reason: 'Jira temporarily unavailable',
    });
    expect(failed.ok && failed.value.kind === 'failed').toBe(true);
    if (!failed.ok || failed.value.kind !== 'failed') return;
    expect(failed.value.session.pendingPatch).toEqual({ description: { version: 1, type: 'doc', content: [] } });
    expect(failed.value.session.proposalId).toBe(completed.value.session.proposalId);
    expect(failed.value.session.proposedAgainst).toEqual(initialRevision);
    expect(failed.value.session.publication?.jobId).toBe(approval.value.publicationJobId);
    expect(failed.value.session.lastPublishError).toBe('Jira temporarily unavailable');
    const duplicate = await markPublishFailed(state.ports, {
      projectId: 'project-1',
      sessionId: completed.value.session.id,
      publicationJobId: approval.value.publicationJobId,
      reason: 'Jira temporarily unavailable',
    });
    expect(duplicate.ok && duplicate.value.kind === 'already_failed').toBe(true);

    const retry = await retryPublish(state.ports, {
      projectId: 'project-1',
      sessionId: completed.value.session.id,
      publicationJobId: approval.value.publicationJobId,
    });
    expect(retry.ok && retry.value.kind === 'publishing').toBe(true);
    if (!retry.ok || retry.value.kind !== 'publishing') return;
    expect(retry.value.session.publication).toEqual(failed.value.session.publication);
    expect(retry.value.session.pendingPatch).toEqual(failed.value.session.pendingPatch);
    const republished = await markPublishCompleted(state.ports, {
      projectId: 'project-1',
      sessionId: completed.value.session.id,
      publicationJobId: approval.value.publicationJobId,
      publishedRevision: { revision: '2', hash: 'hash-2' },
    });
    expect(republished.ok && republished.value.kind === 'completed').toBe(true);
    if (republished.ok && republished.value.kind === 'completed') {
      expect(republished.value.session.status).toBe('completed');
      expect(republished.value.session.lastPublishedJobId).toBe(approval.value.publicationJobId);
    }
  });

  it('rejects retrying a failed session without publication ownership', async () => {
    const state = setup();
    const started = await startCollaborativeEdit(state.ports, {
      projectId: 'project-1', createdBy: 'alice', jiraIssue: jiraLocator, stage: 'business_refinement', idempotencyKey: 'start-no-publication',
    });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    state.sessions.values.set(started.value.session.id, {
      ...started.value.session,
      status: 'failed',
    });
    const retry = await retryPublish(state.ports, {
      projectId: 'project-1',
      sessionId: started.value.session.id,
      publicationJobId: 'missing-publication',
    });
    expect(retry.ok).toBe(false);
    if (!retry.ok) expect(retry.error.code).toBe('publication_missing');
  });
});
