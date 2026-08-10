import type {
  AgentJobLease as ContractAgentJobLease,
  AgentJobPayload as ContractAgentJobPayload,
  AgentProposalResult as ContractAgentProposalResult,
  AgentQuestionResult as ContractAgentQuestionResult,
  AgentJobStatus as ContractAgentJobStatus,
  EvidenceReference,
  JiraIssueIdentity as ContractJiraIssueIdentity,
  JiraIssueLocator as ContractJiraIssueLocator,
  JiraIssuePatch as ContractJiraIssuePatch,
  JiraIssueRevision as ContractJiraIssueRevision,
  JiraIssueSnapshot as ContractJiraIssueSnapshot,
} from '@agentboard/contracts';

export type CollaborativeEditStage =
  | 'business_refinement'
  | 'technical_resolution';

export type CollaborativeEditStatus =
  | 'queued'
  | 'agent_working'
  | 'needs_human'
  | 'draft_ready'
  | 'publishing'
  | 'completed'
  | 'failed';

/** Agent-job status mirrors the wire/migration vocabulary; it has no invented `completed` value. */
export type AgentJobStatus = ContractAgentJobStatus;

/** Provider identity is deliberately independent from AgentBoard project membership. */
export type JiraIssueIdentity = ContractJiraIssueIdentity;
export type JiraIssueLocator = ContractJiraIssueLocator;
export type JiraRevision = ContractJiraIssueRevision;
export type JiraIssuePatch = ContractJiraIssuePatch;
export type JiraIssueSnapshot = ContractJiraIssueSnapshot;
export type AgentJobLease = ContractAgentJobLease;
export type AgentJobPayload = ContractAgentJobPayload;

export type AgentQuestionResult = ContractAgentQuestionResult;

/** The runner result is canonical; AgentBoard assigns proposalId when recording it. */
export type AgentProposalResult = ContractAgentProposalResult;

export type AgentJobResult = AgentQuestionResult | AgentProposalResult;

export interface AgentJob {
  readonly id: string;
  readonly projectId: string;
  readonly status: AgentJobStatus;
  readonly payload: AgentJobPayload;
  readonly attempts: number;
  readonly result: AgentJobResult | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface NewAgentJob {
  readonly id: string;
  readonly projectId: string;
  readonly payload: AgentJobPayload;
  readonly idempotencyKey: string;
  readonly createdAt: Date;
}

/** A lease is ephemeral claim state, not part of the durable AgentJob shape. */
export interface ClaimedAgentJob {
  readonly job: AgentJob;
  readonly lease: AgentJobLease;
}

export function jobSessionId(job: AgentJob): string {
  return job.payload.sessionId;
}

export function jobStage(job: AgentJob): CollaborativeEditStage | null {
  return job.payload.primitive === 'collaborative_edit' ? job.payload.stage : null;
}

/** A persisted turn carries the exact contract fields plus DB-only coordination data. */
export interface QuestionTurn {
  readonly kind: 'question';
  readonly id: string;
  readonly sessionId: string;
  readonly authorType: 'agent';
  readonly prompt: string;
  readonly rationale: string;
  readonly expectedAnswer?: string;
  readonly evidence: EvidenceReference[];
  readonly status: 'open' | 'answered';
  readonly jobId: string;
  readonly idempotencyKey: string;
  readonly createdAt: Date;
}

export interface AnswerTurn {
  readonly kind: 'answer';
  readonly id: string;
  readonly sessionId: string;
  readonly authorType: 'human';
  readonly questionId: string;
  readonly answer: string;
  /** The contract intentionally omits a human identity; this is operational metadata. */
  readonly author: string;
  readonly idempotencyKey: string;
  readonly createdAt: Date;
}

export type ConversationTurn = QuestionTurn | AnswerTurn;

export interface PublicationAttempt {
  readonly jobId: string;
  readonly idempotencyKey: string;
  readonly expectedBaseRevision: JiraRevision;
  readonly requestedAt: Date;
}

/** Approval identity retained after publication for safe duplicate detection. */
export interface PublishedApproval {
  readonly proposalId: string;
  readonly publication: PublicationAttempt;
}

export interface CollaborativeEditSession {
  readonly id: string;
  readonly projectId: string;
  /** Internal audit actor; not part of the public create-session wire body. */
  readonly createdBy: string;
  /** Concrete Jira connection selected by the project/site adapter. */
  readonly jiraIntegrationId: string;
  readonly stage: CollaborativeEditStage;
  readonly jiraIssue: JiraIssueIdentity;
  readonly status: CollaborativeEditStatus;
  readonly baseJiraRevision: JiraRevision;
  /** The only proposed product output; cleared after a successful Jira publish. */
  readonly pendingPatch: JiraIssuePatch | null;
  readonly proposalId: string | null;
  readonly proposedAgainst: JiraRevision | null;
  readonly proposedRationale: string | null;
  readonly proposalCreatedAt: Date | null;
  readonly proposedEvidence: EvidenceReference[];
  readonly activeQuestionId: string | null;
  readonly publication: PublicationAttempt | null;
  readonly lastPublishedJobId: string | null;
  readonly lastPublishedApproval: PublishedApproval | null;
  readonly lastPublishError: string | null;
  readonly startIdempotencyKey: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** Persistence-level optimistic concurrency, separate from Jira's revision. */
  readonly version: number;
}

export function sameJiraRevision(left: JiraRevision, right: JiraRevision): boolean {
  return left.revision === right.revision && left.hash === right.hash;
}

/** Compares persisted JSON-shaped values without making object key order observable. */
export function sameJsonValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => sameJsonValue(value, right[index]));
  }
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord);
  const rightKeys = Object.keys(rightRecord);
  return leftKeys.length === rightKeys.length &&
    leftKeys.every(key => Object.prototype.hasOwnProperty.call(rightRecord, key) && sameJsonValue(leftRecord[key], rightRecord[key]));
}

export function isCollaborativeEditStage(value: string): value is CollaborativeEditStage {
  return value === 'business_refinement' || value === 'technical_resolution';
}

export function isCollaborativeEditStatus(value: string): value is CollaborativeEditStatus {
  return value === 'queued' ||
    value === 'agent_working' ||
    value === 'needs_human' ||
    value === 'draft_ready' ||
    value === 'publishing' ||
    value === 'completed' ||
    value === 'failed';
}
