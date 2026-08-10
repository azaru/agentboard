import type {
  AgentJob,
  AgentJobResult,
  CollaborativeEditSession,
  CollaborativeEditStage,
  ConversationTurn,
  JiraIssueIdentity,
  JiraIssueLocator,
  JiraIssueSnapshot,
  JiraIssuePatch,
  JiraRevision,
  AgentJobLease,
  ClaimedAgentJob,
  NewAgentJob,
} from '../domain/types.js';

export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  next(): string;
}

export interface CollaborativeEditSessionRepository {
  getById(input: { projectId: string; sessionId: string }): Promise<CollaborativeEditSession | null>;
  findByStartIdempotencyKey(input: {
    projectId: string;
    issueId: string;
    stage: CollaborativeEditStage;
    idempotencyKey: string;
  }): Promise<CollaborativeEditSession | null>;
  /** Atomic idempotent creation; implementations should use INSERT ... ON CONFLICT DO NOTHING. */
  insert(session: CollaborativeEditSession): Promise<'inserted' | 'already_exists'>;
  save(session: CollaborativeEditSession): Promise<void>;
}

export interface ConversationRepository {
  listTurns(input: { projectId: string; sessionId: string }): Promise<readonly ConversationTurn[]>;
  findTurnByIdempotencyKey(input: {
    projectId: string;
    sessionId: string;
    idempotencyKey: string;
  }): Promise<ConversationTurn | null>;
  appendTurn(input: { projectId: string; turn: ConversationTurn }): Promise<void>;
}

export interface EnqueueAgentJobResult {
  readonly kind: 'enqueued' | 'already_enqueued';
  readonly job: AgentJob;
}

export interface ClaimAgentJobInput {
  readonly projectId: string;
  readonly ownerId: string;
  readonly leaseDurationMs: number;
  readonly now: Date;
  /** Claims are primitive-scoped so a collaborative runner cannot take execution work. */
  readonly primitive: 'collaborative_edit';
}

export type CompleteAgentJobQueueResult =
  | { readonly kind: 'succeeded'; readonly job: AgentJob }
  | { readonly kind: 'already_succeeded'; readonly job: AgentJob }
  | { readonly kind: 'stale_fence'; readonly job: AgentJob | null }
  | { readonly kind: 'not_found' };

export interface CompleteAgentJobInput {
  readonly projectId: string;
  readonly jobId: string;
  readonly lease: AgentJobLease;
  readonly result: AgentJobResult;
  readonly completedAt: Date;
}

export interface AgentJobQueue {
  enqueue(input: NewAgentJob): Promise<EnqueueAgentJobResult>;
  claimNext(input: ClaimAgentJobInput): Promise<ClaimedAgentJob | null>;
  complete(input: CompleteAgentJobInput): Promise<CompleteAgentJobQueueResult>;
}

export interface JiraIssueReader {
  /** The adapter resolves the project/site to a concrete Jira connection. */
  readIssue(input: {
    readonly projectId: string;
    readonly locator: JiraIssueLocator;
  }): Promise<{ readonly integrationId: string; readonly snapshot: JiraIssueSnapshot }>;
}

/** Mirrors the Jira snapshot/revision required by the relational work-item FK. */
export interface JiraWorkItemRepository {
  recordSnapshot(input: {
    readonly projectId: string;
    readonly integrationId: string;
    readonly snapshot: JiraIssueSnapshot;
  }): Promise<void>;
  recordPublishedRevision(input: {
    readonly projectId: string;
    readonly integrationId: string;
    readonly identity: JiraIssueIdentity;
    readonly revision: JiraRevision;
  }): Promise<void>;
}

export interface JiraUpdateRequest {
  readonly idempotencyKey: string;
  readonly sessionId: string;
  readonly projectId: string;
  readonly integrationId: string;
  readonly jiraIssue: JiraIssueIdentity;
  readonly expectedBaseRevision: JiraRevision;
  readonly patch: JiraIssuePatch;
  readonly requestedAt: Date;
}

export type EnqueueJiraUpdateResult =
  | { readonly kind: 'enqueued'; readonly jobId: string }
  | { readonly kind: 'already_enqueued'; readonly jobId: string };

export interface JiraUpdateOutbox {
  enqueue(input: JiraUpdateRequest): Promise<EnqueueJiraUpdateResult>;
  /** Reactivates the existing publication job after a failed/dead-lettered delivery. */
  retry(input: {
    readonly projectId: string;
    readonly integrationId: string;
    readonly sessionId: string;
    readonly publicationJobId: string;
    readonly idempotencyKey: string;
    readonly jiraIssue: JiraIssueIdentity;
    readonly expectedBaseRevision: JiraRevision;
    readonly patch: JiraIssuePatch;
  }): Promise<{ readonly kind: 'retried' | 'already_pending'; readonly jobId: string }>;
}

/** Derives the durable link shown to a human from the stable session identity. */
export interface WorkspaceUrlFactory {
  create(input: { readonly projectId: string; readonly sessionId: string }): string;
}

export interface JiraWorkspaceLinkRequest {
  readonly idempotencyKey: string;
  readonly projectId: string;
  readonly integrationId: string;
  readonly sessionId: string;
  readonly jiraIssue: JiraIssueIdentity;
  readonly workspaceUrl: string;
  readonly requestedAt: Date;
}

export type EnqueueJiraWorkspaceLinkResult =
  | { readonly kind: 'enqueued'; readonly jobId: string }
  | { readonly kind: 'already_enqueued'; readonly jobId: string };

/** Schedules the Jira-side link effect; implementations must be idempotent by key. */
export interface JiraWorkspaceLinkOutbox {
  enqueue(input: JiraWorkspaceLinkRequest): Promise<EnqueueJiraWorkspaceLinkResult>;
}

/**
 * All repositories participating in one policy operation are exposed through this
 * transaction boundary. A Postgres implementation can map it to a client transaction;
 * unit tests can use an in-memory snapshot. No persistence technology leaks into core.
 */
export interface CollaborativeEditTransaction {
  readonly sessions: CollaborativeEditSessionRepository;
  readonly conversations: ConversationRepository;
  readonly jobs: AgentJobQueue;
  readonly jiraWorkItems: JiraWorkItemRepository;
  readonly jiraUpdates: JiraUpdateOutbox;
  readonly workspaceLinks: JiraWorkspaceLinkOutbox;
}

export interface CollaborativeEditUnitOfWork {
  run<T>(work: (transaction: CollaborativeEditTransaction) => Promise<T>): Promise<T>;
}

export interface CollaborativeEditPorts {
  readonly unitOfWork: CollaborativeEditUnitOfWork;
  readonly jira: JiraIssueReader;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly workspaceUrls: WorkspaceUrlFactory;
}
