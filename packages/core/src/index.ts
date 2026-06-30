// Re-export entire public API

export type {
  TaskState,
  EnabledProjectIntegration,
  Organization,
  Project,
  ProjectIntegration,
  ProjectTemplate,
  AgentExecutorType,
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
  CommentMirrorJob,
  CommentMirrorJobStatus,
  ClaimedCommentMirrorJob,
  ContextEvidence,
  ContextEvidenceKind,
  ContextEvidenceCacheEntry,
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
  DocumentationPublishJob,
  DocumentationPublishJobStatus,
  PrOpenJob,
  PrOpenJobStatus,
  ClaimedWorkItemTransitionJob,
  WorkItemTransitionJob,
  WorkItemTransitionJobStatus,
  WorkflowActionRun,
  WorkflowActionStatus,
  VerificationCheck,
  VerificationTrustLevel,
  VerificationAttestation,
  RunVerificationResult,
  Db,
} from './types.js';

export type {
  AdapterRuntime,
  AdapterArtifact,
  ArtifactPublishPlan,
  ArtifactPublishResult,
  ArtifactPublishTaskContext,
  AdapterCapabilities,
  AdapterCapabilityName,
  AdapterKind,
  ArtifactPublishCapability,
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
export { capabilityNames, readStateMap } from './adapters.js';

export type {
  WorkflowConfig,
  StateConfig,
  WorkflowAction,
  JiraAdapterConfig,
  ValidationResult,
} from './config.js';
export { parseConfig, allowedTransitions } from './config.js';

export {
  ACCEPTANCE_SCHEMA_VERSION,
  ACCEPTANCE_SCHEMA_VERSION_V1,
  parseAcceptance,
  type AcceptanceCriterion,
  type AcceptanceSpec,
} from './acceptance.js';

export {
  TECHNICAL_SCOPE_SCHEMA_VERSION,
  parseTechnicalScope,
  validateTechnicalScopeAcceptanceRefs,
  type TechnicalScope,
} from './technicalScope.js';

export { createPool, withTransaction } from './db.js';
export {
  ALLOW_NON_TEST_DATABASE_ENV,
  extractDatabaseName,
  isClearlyTestDatabase,
  shouldSkipIntegrationTests,
} from './integrationTestGuard.js';

export { appendEvent, listEvents } from './events.js';

export {
  createProject,
  createProjectIntegration,
  deleteProject,
  getDefaultOrganization,
  getProject,
  getProjectIntegrationCredentials,
  getProjectTemplate,
  listProjectIntegrations,
  listEnabledProjectIntegrationsByProvider,
  listProjects,
  listProjectTemplates,
  updateProjectIntegration,
} from './projects.js';

export {
  applyProjectConfig,
  getProjectWorkflow,
} from './projectWorkflow.js';

export {
  AGENT_PROFILE_CAPABILITIES,
  createAgentProfile,
  DEFAULT_AGENT_PROFILES,
  ensureDefaultAgentProfiles,
  fallbackAgentProfileSnapshot,
  listAgentProfiles,
  REFERENCE_BYO_AGENT_PROFILE_KEYS,
  resolveAgentProfileForTask,
  snapshotAgentProfile,
  updateAgentProfile,
} from './agentProfiles.js';

export {
  createExternalTaskForProjectIfAbsent,
  createTaskForProject,
  getProjectTask,
  getTaskByExternal,
  listProjectTasks,
  moveProjectTask,
  checkProjectTaskChecklistItem,
  claimProjectTask,
  claimNextProjectTask,
  releaseProjectTask,
  completeProjectTask,
  markTaskExternalDeleted,
  restoreTaskExternal,
  updateProjectTaskMetadata,
  validateTaskMetadata,
  type ProjectTaskRef,
  type TaskMetadata,
  type TaskMetadataAutomation,
  type TaskMetadataAutomationSource,
  type TaskMetadataFilter,
  type TransitionPrincipal,
} from './tasks.js';

export {
  createPendingRun,
  createRun,
  getRun,
  getRunProjectScope,
  listRuns,
  startRun,
  finishRun,
  type CreatePendingRunInput,
  type PendingRunAgentProfile,
} from './runs.js';

export {
  createDesignDecision,
  DECISION_STATUSES,
  DECISION_TYPES,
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
  getContextEvidenceCache,
  setContextEvidenceCache,
} from './contextEvidenceCache.js';

export {
  contextBudgetFromAgentProfile,
  selectContextEvidence,
  type ContextDiscardReason,
  type ContextEvidenceDiscard,
  type ContextEvidenceSelection,
} from './contextScoring.js';

export {
  normalizeRunUsage,
  outputWithNormalizedUsage,
} from './runUsage.js';

export {
  createEmbeddingProviderFromEnv,
  createOpenAICompatibleEmbeddingProvider,
  EmbeddingProviderError,
  type EmbeddingProvider,
  type OpenAICompatibleEmbeddingProviderConfig,
} from './embeddingProvider.js';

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
  evaluateSemanticMemoryRecall,
  type SemanticMemoryEvaluationCase,
  type SemanticMemoryEvaluationResult,
} from './semanticMemoryEvaluation.js';

export {
  evaluatePolicyGates,
  type PolicyGateDecision,
  type PolicyGateReason,
} from './policyGates.js';

export {
  listWorkflowActionRuns,
  recordWorkflowActionRun,
} from './workflowActionRuns.js';

export {
  contextSourcesForWorkflow,
  documentationFromEvidence,
  gatherContextEvidence,
  isBuiltInContextSource,
} from './application/contextOrchestrator.js';

export {
  contextPrepareSources,
  decisionCheckAreas,
  executeRunFinishedActions,
  recordWorkItemActions,
  workflowActionContextForTask,
  type WorkflowActionContext,
} from './application/workflowActionEngine.js';

export {
  finishRunWorkItem,
  getRunById,
  getRunWorkItem,
  listRunItems,
  recordRunDeliveredContextWork,
  startRunWork,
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
  computeProjectMetrics,
  getProjectMetrics,
  type ComputeMetricsOptions,
  type MetricsEvent,
  type ProjectMetrics,
  type WaitingOnHumanAgeMetrics,
} from './application/projectMetrics.js';

export {
  getProjectDashboard,
  type ProjectDashboard,
} from './application/projectDashboard.js';

export {
  computeProjectAdoption,
  getProjectAdoption,
  type AdoptionEvent,
  type ProjectAdoption,
} from './application/projectAdoption.js';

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
  createProjectAgentProfile,
  listProjectAgentProfiles,
  updateProjectAgentProfile,
  type ProjectAgentProfileCreateInput,
  type ProjectAgentProfileManagementInput,
  type ProjectAgentProfileUpdateInput,
} from './application/agentProfileManagement.js';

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
  MAX_OUTBOX_ATTEMPTS,
  listProjectOutboxIssues,
  retryProjectOutboxIssue,
  type ListProjectOutboxIssuesInput,
  type OutboxIssue,
  type OutboxIssueKind,
  type RetryProjectOutboxIssueInput,
} from './outboxIssues.js';

export {
  attachTaskContextDoc,
  claimNextTaskInProject,
  claimProjectTaskWork,
  completeProjectTaskWork,
  createProjectTask,
  createTaskRun,
  getTaskContextDocs,
  getTaskDetail,
  listProjectTaskItems,
  listTaskComments,
  moveTaskInProject,
  releaseProjectTaskWork,
  setTaskMetadata,
  type TaskDetail,
} from './application/taskOperations.js';

export {
  publishDesignDecision,
} from './application/decisionPublishing.js';

export {
  addTaskCommentAndQueueMirrors,
  enqueueCommentMirrorJobsForComment,
  type AddTaskCommentResult,
  type CommentMirrorPlanInput,
} from './application/commentMirroring.js';

export {
  clarifySlaDurationSeconds,
  listProjectClarificationSlaItems,
  processClarificationSlaBreaches,
  type ClarificationSlaItem,
  type ClarificationSlaStatus,
  type ClarificationSlaSweepResult,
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
  enqueueArtifactPublishJobs,
} from './application/publicationOutbox.js';

export {
  enqueuePrOpenJobs,
} from './application/pullRequestOutbox.js';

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
  resolveJiraProjectBoardMappings,
  type JiraProjectBoardMapping,
} from './application/jiraBoardMapping.js';

export {
  answerClarificationThread,
  getClarificationThreadProjection,
  type ClarificationThread,
  type ClarificationThreadProjection,
} from './application/clarificationThreads.js';

export { attachContext, getContext } from './context.js';

export { addComment, listComments } from './comments.js';

export {
  claimCommentMirrorJobs,
  enqueueCommentMirrorJob,
  markCommentMirrorJobFailed,
  markCommentMirrorJobSucceeded,
  type CommentMirrorJobInput,
} from './commentMirrorJobs.js';

export {
  listDocumentationSyncIssues,
  recordDocumentationSyncIssue,
  resolveDocumentationSyncIssue,
  resolveStaleDocumentationSyncIssues,
  type DocumentationSyncIssueInput,
} from './documentationSyncIssues.js';

export {
  createRunContextEvidenceSnapshot,
  getRunContextEvidenceSnapshot,
  listRunContextEvidenceSnapshots,
  recordRunDeliveredContext,
  type RunDocumentationEvidence,
} from './runContextEvidenceSnapshots.js';

export {
  claimDocumentationPublishJobs,
  enqueueDocumentationPublishJob,
  getDocumentationDocument,
  getDocumentationDocumentByPublishKey,
  markDocumentationPublishJobFailed,
  markDocumentationPublishJobSucceeded,
  markMissingDocumentationDeleted,
  searchDocumentation,
  updateDocumentationSyncState,
  upsertDocumentationDocument,
} from './documentation.js';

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

export { migrate } from './migrate.js';
