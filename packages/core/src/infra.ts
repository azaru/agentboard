export { createPool, withTransaction } from './db.js';
export { migrate } from './migrate.js';
export type {
  CommentMirrorJob,
  Db,
  DocumentationPublishJob,
  PrOpenJob,
} from './types.js';
export { appendEvent } from './events.js';
export { attachContext, getContext } from './context.js';
export { addComment, listComments } from './comments.js';
export {
  createProject,
  createProjectIntegration,
  getDefaultOrganization,
  getProjectTemplate,
  getProjectIntegrationCredentials,
  listEnabledProjectIntegrationsByProvider,
  listProjectIntegrations,
  updateProjectIntegration,
} from './projects.js';
export {
  chunkSemanticText,
  claimSemanticMemoryIndexJobs,
  enqueueSemanticMemoryIndexJob,
  findSimilarTasksByText,
  findSimilarTasksSemantically,
  hashSemanticContent,
  indexDocumentationSemanticMemory,
  indexTaskSemanticMemory,
  processSemanticMemoryIndexJob,
  processSemanticMemoryIndexJobs,
  searchDocumentationSemantically,
  type ChunkTextOptions,
  type SemanticMemoryIndexJob,
  type SemanticMemoryIndexJobStatus,
  type SemanticMemoryIndexResult,
  type SemanticMemorySourceType,
  type SemanticSearchOptions,
} from './semanticMemory.js';
export {
  createEmbeddingProviderFromEnv,
  createOpenAICompatibleEmbeddingProvider,
  EmbeddingProviderError,
  type OpenAICompatibleEmbeddingProviderConfig,
} from './embeddingProvider.js';
export {
  normalizeRunUsage,
  outputWithNormalizedUsage,
} from './runUsage.js';
export {
  evaluatePolicyGates,
} from './policyGates.js';
export {
  getContextEvidenceCache,
  setContextEvidenceCache,
} from './contextEvidenceCache.js';
export {
  createPendingRun,
  createRun,
  finishRun,
  getRun,
  getRunProjectScope,
  listRuns,
  startRun,
  type CreatePendingRunInput,
  type PendingRunAgentProfile,
} from './runs.js';
export {
  checkProjectTaskChecklistItem,
  claimNextProjectTask,
  claimProjectTask,
  completeProjectTask,
  createTaskForProject,
  getProjectTask,
  getTaskByExternal,
  listProjectTasks,
  moveProjectTask,
  releaseProjectTask,
} from './application/taskUseCases.js';
export {
  createDesignDecision,
  getDesignDecision,
  listDesignDecisions,
  markMissingSyncedDesignDecisionsDeleted,
  setDecisionConfluencePublishKey,
  updateDesignDecision,
  upsertSyncedDesignDecision,
  type DesignDecisionInput,
  type DesignDecisionUpdate,
  type SyncedDesignDecisionInput,
} from './designDecisions.js';
export {
  claimCommentMirrorJobs,
  enqueueCommentMirrorJob,
  markCommentMirrorJobFailed,
  markCommentMirrorJobSucceeded,
  type CommentMirrorJobInput,
} from './commentMirrorJobs.js';
export {
  enqueueCommentMirrorJobsForComment,
  type CommentMirrorPlanner,
  type CommentMirrorPlanInput,
} from './application/commentMirroring.js';
export {
  claimDocumentationPublishJobs,
  enqueueDocumentationPublishJob,
  getDocumentationDocument,
  getDocumentationDocumentByPublishKey,
  markMissingDocumentationDeleted,
  markDocumentationPublishJobFailed,
  markDocumentationPublishJobSucceeded,
  searchDocumentation,
  updateDocumentationSyncState,
  upsertDocumentationDocument,
  type DocumentationPublishJobInput,
} from './documentation.js';
export {
  listDocumentationSyncIssues,
  recordDocumentationSyncIssue,
  resolveDocumentationSyncIssue,
  resolveStaleDocumentationSyncIssues,
  type DocumentationSyncIssueInput,
} from './documentationSyncIssues.js';
export {
  claimPrOpenJobs,
  enqueuePrOpenJob,
  markPrOpenJobFailed,
  markPrOpenJobSucceeded,
  type PrOpenJobInput,
} from './prOpenJobs.js';
export {
  claimWorkItemTransitionJobs,
  enqueueWorkItemTransitionJob,
  markWorkItemTransitionJobFailed,
  markWorkItemTransitionJobSucceeded,
  type WorkItemTransitionJobInput,
} from './workItemTransitionJobs.js';
export {
  createRunContextEvidenceSnapshot,
  getRunContextEvidenceSnapshot,
  listRunContextEvidenceSnapshots,
  recordRunDeliveredContext,
  type RunDocumentationEvidence,
} from './runContextEvidenceSnapshots.js';
export {
  ALLOW_NON_TEST_DATABASE_ENV,
  extractDatabaseName,
  isClearlyTestDatabase,
  shouldSkipIntegrationTests,
} from './integrationTestGuard.js';

export { createPostgresCollaborativeEditUnitOfWork } from './product-reset/infra/pg/collaborativeEditUnitOfWork.js';
export {
  createPostgresProductResetPersistence,
} from './product-reset/infra/pg/productResetPersistence.js';
export {
  createCollaborativeEditSession,
  getCollaborativeEditSession,
  listCollaborativeEditSessions,
  findCollaborativeEditSessionByStartIdempotencyKey,
  getApplicationCollaborativeEditSession,
  findApplicationCollaborativeEditSessionByStartIdempotencyKey,
  insertApplicationCollaborativeEditSession,
  saveApplicationCollaborativeEditSession,
} from './product-reset/infra/pg/collaborativeEditSessions.js';
export {
  enqueueAgentJob,
  enqueueAgentJobWithOutcome,
  claimAgentJobs,
  getAgentJob,
  heartbeatAgentJob,
  markAgentJobSucceeded,
  markAgentJobFailed,
} from './product-reset/infra/pg/agentJobs.js';
export {
  enqueueOutboxJob,
  enqueueOutboxJobWithOutcome,
  getOutboxJob,
  claimOutboxJobs,
  retryOutboxJob,
  markOutboxJobSucceeded,
  markOutboxJobFailed,
} from './product-reset/infra/pg/outboxJobs.js';
export {
  getJiraWorkItem,
  getJiraWorkItemById,
  listJiraWorkItems,
  updateJiraWorkItemRevision,
  upsertJiraWorkItem,
} from './product-reset/infra/pg/jiraWorkItems.js';
export type {
  AgentJob,
  AgentJobClaim,
  AgentJobStage,
  AgentJobStatus,
  EnqueueAgentJobInput,
  EnqueueAgentJobOutcome,
  ClaimAgentJobsInput,
} from './product-reset/infra/pg/agentJobs.js';
export type {
  OutboxJob,
  OutboxJobRow,
  OutboxJobStatus,
  EnqueueOutboxJobInput,
  EnqueueOutboxJobOutcome,
  ClaimOutboxJobsInput,
} from './product-reset/infra/pg/outboxJobs.js';
export type {
  CollaborativeEditSessionRow,
  CollaborativeEditSession,
  CreateCollaborativeEditSessionInput,
  InsertApplicationCollaborativeEditSessionInput,
  SaveApplicationCollaborativeEditSessionInput,
  CollaborativeEditSessionWithWorkItem,
} from './product-reset/infra/pg/collaborativeEditSessions.js';
export type {
  JiraWorkItem,
  JiraWorkItemRow,
  JiraWorkItemLookup,
  UpsertJiraWorkItemInput,
} from './product-reset/infra/pg/jiraWorkItems.js';

export {
  createRunnerPairing,
  exchangeRunnerPairing,
  getRunnerPairing,
  hashRunnerPairingCode,
} from './product-reset/infra/pg/runnerPairings.js';
export type {
  RunnerPairing,
  RunnerPairingRow,
  CreateRunnerPairingInput,
  ExchangeRunnerPairingInput,
  ExchangeRunnerPairingResult,
} from './product-reset/infra/pg/runnerPairings.js';
export {
  getRunnerRegistration,
  getRunnerRegistrationByApiKey,
  heartbeatRunner,
  listRunnerRegistrations,
  registerRunner,
  rowToRunnerRegistration,
  setRunnerRegistrationStatus,
} from './product-reset/infra/pg/runnerRegistrations.js';
export type {
  RunnerRegistration,
  RunnerRegistrationRow,
  RunnerRegistrationStatus,
  RegisterRunnerInput,
} from './product-reset/infra/pg/runnerRegistrations.js';
export {
  getProjectRepository,
  listProjectRepositories,
  rowToProjectRepository,
  setProjectRepositoryEnabled,
  upsertProjectRepository,
} from './product-reset/infra/pg/projectRepositories.js';
export type {
  ProjectRepository,
  ProjectRepositoryRow,
  UpsertProjectRepositoryInput,
} from './product-reset/infra/pg/projectRepositories.js';
export {
  completeExecutionSession,
  createExecutionSession,
  failExecutionSession,
  findExecutionSessionByStartIdempotencyKey,
  getExecutionSession,
  transitionExecutionSession,
} from './product-reset/infra/pg/executionSessions.js';
export type {
  ExecutionSession,
  ExecutionSessionRow,
  ExecutionSessionStatus,
  CreateExecutionSessionInput,
} from './product-reset/infra/pg/executionSessions.js';
export {
  answerConversationQuestion,
  appendConversationQuestion,
  findConversationTurnByIdempotencyKey,
  getConversationTurn,
  getOpenConversationQuestion,
  listConversationTurns,
  rowToConversationTurn,
} from './product-reset/infra/pg/conversationTurns.js';
export type {
  ConversationTurn,
  ConversationTurnRow,
  ConversationTurnType,
  ConversationQuestionTurn,
  ConversationAnswerTurn,
  AppendConversationQuestionInput,
  AnswerConversationQuestionInput,
} from './product-reset/infra/pg/conversationTurns.js';
