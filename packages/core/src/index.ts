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
  AgentProfileSnapshot,
  Task,
  Run,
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
  DesignDecision,
  DesignDecisionStatus,
  DesignDecisionType,
  DocumentationDocument,
  DocumentationSearchResult,
  DocumentationPublishJob,
  DocumentationPublishJobStatus,
  WorkflowActionRun,
  WorkflowActionStatus,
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

export { createPool, withTransaction } from './db.js';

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
  createAgentProfile,
  ensureDefaultAgentProfiles,
  fallbackAgentProfileSnapshot,
  listAgentProfiles,
  resolveAgentProfileForTask,
  snapshotAgentProfile,
  updateAgentProfile,
} from './agentProfiles.js';

export {
  createTaskForProject,
  getProjectTask,
  getTaskByExternal,
  listProjectTasks,
  moveProjectTask,
  claimProjectTask,
  claimNextProjectTask,
  releaseProjectTask,
  completeProjectTask,
  markTaskExternalDeleted,
  restoreTaskExternal,
  type ProjectTaskRef,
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
  startRunWork,
  type RunListInput,
  type RunWorkItem,
} from './application/runUseCases.js';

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
  addExternalComment,
  alignExternalWorkItemState,
  deleteExternalWorkItem,
  listExternalWorkItems,
  moveExternalWorkItem,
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
  resolveJiraProjectBoardMappings,
  type JiraProjectBoardMapping,
} from './application/jiraBoardMapping.js';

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
  ConflictError,
  InvalidTransitionError,
  UnsupportedCapabilityError,
  ValidationError,
  MigrationNeededError,
} from './errors.js';

export { migrate } from './migrate.js';
