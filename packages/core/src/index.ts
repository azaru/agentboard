// Re-export entire public API

export type {
  TaskState,
  EnabledProjectIntegration,
  Organization,
  Project,
  ProjectIntegration,
  ProjectTemplate,
  AgentProfile,
  AgentProfileCapability,
  AgentProfileSnapshot,
  Task,
  Run,
  RunUsage,
  RunStatus,
  EventRow,
  ContextDoc,
  Comment,
  ContextEvidence,
  ContextEvidenceKind,
  DocumentationSyncIssue,
  DocumentationSyncIssueSeverity,
  DocumentationSyncIssueSourceType,
  RunContextEvidenceSnapshot,
  DeliveredContextFile,
  DesignDecision,
  DesignDecisionStatus,
  DesignDecisionType,
  DocumentationDocument,
  DocumentationSearchResult,
  VerificationCheck,
  VerificationTrustLevel,
  VerificationAttestation,
  RunVerificationResult,
} from './types.js';

export type {
  AdapterRuntime,
  AdapterArtifact,
  DocumentationPublishResult,
  AdapterTaskContext,
  AdapterCapabilities,
  AdapterCapabilityName,
  AdapterKind,
  CapabilityAdapter,
  CatalogCapability,
  CommentMirrorCapability,
  OpenPullRequestCapability,
  PullRequestPlan,
  RunHead,
  ContextSourceCapability,
  DocumentationSyncDocumentInput,
  DocumentationSyncRuntime,
  DiscoverCapability,
  IntegrationCatalogOption,
  IntegrationCatalogResult,
  DocumentationCapability,
  ExecutionCapability,
  ExternalWorkItemSyncInput,
  ExternalWorkRuntime,
  ExternalWorkScope,
  SyncCapability,
  SyncRuntime,
  WebhookCapability,
  WebhookRequest,
  WebhookResponse,
  WebhookRuntime,
  WorkItemSourceCapability,
} from './adapters.js';
export { capabilityNames } from './adapters.js';

export type {
  WorkflowConfig,
  StateConfig,
  WorkflowAction,
  JiraAdapterConfig,
  ValidationResult,
} from './config.js';
export { parseConfig } from './config.js';

export { listEvents } from './events.js';

export {
  deleteProject,
  getProject,
  listProjects,
  listProjectTemplates,
} from './projects.js';

export {
  applyProjectConfig,
  getProjectWorkflow,
} from './projectWorkflow.js';

export {
  createAgentProfile,
  listAgentProfiles,
  updateAgentProfile,
} from './agentProfiles.js';

export type {
  ProjectTaskRef,
  TaskMetadata,
  TaskMetadataAutomation,
  TaskMetadataAutomationSource,
  TaskMetadataFilter,
  TransitionPrincipal,
} from './application/taskUseCases.js';

export {
  checkProjectTaskChecklistItem,
  claimNextProjectTask,
  claimProjectTask,
  completeProjectTask,
  attachProjectTaskContext,
  createProjectTaskRun,
  createTaskForProject,
  getProjectTask,
  getProjectTaskContext,
  getProjectTaskDetail,
  listProjectTaskComments,
  listProjectTasks,
  moveProjectTask,
  releaseProjectTask,
  updateProjectTaskMetadata,
} from './application/taskUseCases.js';

export {
  DECISION_STATUSES,
  DECISION_TYPES,
} from './designDecisions.js';

export {
  contextBudgetFromAgentProfile,
  selectContextEvidence,
  type ContextDiscardReason,
  type ContextEvidenceDiscard,
  type ContextEvidenceSelection,
} from './contextScoring.js';

export {
  type EmbeddingProvider,
} from './embeddingProvider.js';

export {
  createProductResetApplicationService,
  ProductResetError,
  selectGitHubIntegration,
  type ProductResetActor,
  type ProductResetApplicationService,
  type ProductResetContextReader,
  type ProductResetErrorCode,
  type ProductResetGitHubReader,
  type GitHubIntegrationSelectionCandidate,
  type ProductResetJiraReader,
  type ProductResetServiceDependencies,
  type CollaborativeEditSessionListFilter,
} from './product-reset/application/productResetService.js';

export {
  type PolicyGateDecision,
  type PolicyGateReason,
} from './domain/policyGates.js';

export {
  finishRunWorkItem,
  getRunById,
  getRunWorkItem,
  listRunItems,
  recordRunDeliveredContextWork,
  startRunWork,
  type CommentMirrorPlanner,
  type ContextSourceProvider,
  type PullRequestPlanner,
  type RunListInput,
  type RunWorkItem,
} from './application/runUseCases.js';

export {
  recordAttendedVerification,
} from './application/taskVerification.js';

export {
  createProjectWithIntegrations,
  type ProjectIntegrationProvisionInput,
  type ProjectProvisionInput,
  type ProjectProvisionResult,
} from './application/projectProvisioning.js';

export {
  syncProjectIntegration,
  type ProjectIntegrationSyncInput,
} from './application/projectIntegrationSync.js';

export {
  getProjectDashboard,
  type ProjectDashboard,
} from './application/projectDashboard.js';

export {
  exportProjectAuditEvents,
  type AuditResult,
  type ProjectAuditEvent,
  type ProjectAuditExportInput,
} from './application/projectAudit.js';

export {
  createProjectIntegrationSettings,
  discoverProjectIntegrationSettings,
  listProjectIntegrationCatalog,
  listProjectIntegrationSettings,
  updateProjectIntegrationSettings,
  type ProjectIntegrationCatalogInput,
  type ProjectIntegrationCatalogResult,
  type ProjectIntegrationCreateInput,
  type ProjectIntegrationDiscoverInput,
  type ProjectIntegrationDiscoveryResult,
  type ProjectIntegrationManagementInput,
  type ProjectIntegrationUpdateInput,
} from './application/projectIntegrationManagement.js';

export {
  createProjectDesignDecision,
  getProjectDesignDecision,
  listProjectDesignDecisions,
  updateProjectDesignDecision,
  type ProjectDesignDecisionCreateInput,
  type ProjectDesignDecisionGetInput,
  type ProjectDesignDecisionListInput,
  type ProjectDesignDecisionUpdateInput,
} from './application/designDecisionManagement.js';

export {
  getProjectDocumentationDocument,
  searchProjectDocumentation,
  type ProjectDocumentationGetInput,
  type ProjectDocumentationSearchInput,
} from './application/projectDocumentationQueries.js';

export {
  getProjectRunEvidence,
  listProjectMemorySyncIssues,
  listProjectRunEvidence,
  type ProjectMemoryIssuesInput,
  type ProjectRunEvidenceGetInput,
  type ProjectRunEvidenceInput,
} from './application/projectMemoryQueries.js';

export {
  listProjectOutboxIssues,
  retryProjectOutboxIssue,
  type ListProjectOutboxIssuesInput,
  type OutboxIssue,
  type OutboxIssueKind,
  type RetryProjectOutboxIssueInput,
} from './outboxIssues.js';

export {
  publishDesignDecision,
} from './application/decisionPublishing.js';

export {
  addTaskCommentAndQueueMirrors,
  type AddTaskCommentResult,
} from './application/commentMirroring.js';

export {
  processClarificationSlaBreaches,
} from './application/clarificationSla.js';

export {
  addExternalComment,
  alignExternalWorkItemState,
  deleteExternalWorkItem,
  getExternalWorkItemVerificationGate,
  listExternalWorkItems,
  moveExternalWorkItem,
  moveExternalWorkItemByKey,
  recordExternalDelivery,
  recordExternalWorkEvent,
  recordIntegrationEvent,
  restoreExternalWorkItem,
  upsertExternalWorkItem,
  type ExternalWorkItemInput,
} from './application/externalWorkSync.js';

export {
  resolveJiraProjectMappings,
  type JiraProjectMapping,
} from './application/jiraProjectMapping.js';

export {
  answerClarificationThread,
  getClarificationThreadProjection,
  type ClarificationThread,
  type ClarificationThreadProjection,
} from './application/clarificationThreads.js';

export { createApiKey, verifyToken } from './auth.js';

export {
  NotFoundError,
  ClaimConflictError,
  ConflictError,
  InvalidTransitionError,
  UnsupportedCapabilityError,
  ValidationError,
  MigrationNeededError,
} from './errors.js';

export {
  startCollaborativeEdit,
  claimAgentJob,
  completeAgentJob,
  answerQuestion,
  approveProposal,
  retryPublish,
  markPublishCompleted,
  markPublishFailed,
} from './product-reset/application/useCases.js';
export type {
  UseCaseResult,
  StartCollaborativeEditInput,
  StartCollaborativeEditValue,
  ClaimAgentJobInput,
  ClaimAgentJobValue,
  CompleteAgentJobInput,
  CompleteAgentJobValue,
  AnswerQuestionInput,
  AnswerQuestionValue,
  ApproveProposalInput,
  ApproveProposalValue,
  RetryPublishInput,
  RetryPublishValue,
  PublishCompletionInput,
  PublishCompletionValue,
  PublishFailureInput,
  PublishFailureValue,
} from './product-reset/application/useCases.js';
export type {
  CollaborativeEditSession,
  CollaborativeEditStage,
  CollaborativeEditStatus,
  ConversationTurn,
  QuestionTurn,
  AnswerTurn,
  AgentJob,
  NewAgentJob,
  AgentJobLease,
  ClaimedAgentJob,
  AgentJobResult,
  JiraIssueIdentity,
  JiraIssueLocator,
  JiraRevision,
  JiraIssuePatch,
  JiraIssueSnapshot,
  PublicationAttempt,
  PublishedApproval,
} from './product-reset/domain/types.js';
export type {
  Clock,
  IdGenerator,
  CollaborativeEditPorts,
  CollaborativeEditUnitOfWork,
  CollaborativeEditTransaction,
  CollaborativeEditSessionRepository,
  ConversationRepository,
  AgentJobQueue,
  JiraIssueReader,
  JiraWorkItemRepository,
  JiraUpdateOutbox,
  JiraWorkspaceLinkOutbox,
  WorkspaceUrlFactory,
  JiraUpdateRequest,
  JiraWorkspaceLinkRequest,
  EnqueueAgentJobResult,
  CompleteAgentJobQueueResult,
} from './product-reset/application/ports.js';
