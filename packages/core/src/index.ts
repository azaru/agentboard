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
  CommentMirrorCapability,
  ContextSourceCapability,
  DocumentationSyncDocumentInput,
  DocumentationSyncRuntime,
  DiscoverCapability,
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
  BoardConfig,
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
  getTask,
  getTaskByExternal,
  getTaskProjectScope,
  listProjectTasks,
  moveProjectTask,
  claimNextProjectTask,
  markTaskExternalDeleted,
  restoreTaskExternal,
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
  getDesignDecision,
  listDesignDecisions,
  setDecisionConfluencePublishKey,
  updateDesignDecision,
  type DesignDecisionInput,
  type DesignDecisionUpdate,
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
  listProjectIntegrationSettings,
  updateProjectIntegrationSettings,
  type ProjectIntegrationCreateInput,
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
  attachTaskContextDoc,
  claimNextTaskInProject,
  claimTaskWork,
  completeTaskWork,
  createProjectTask,
  createTaskRun,
  getTaskContextDocs,
  getTaskDetail,
  listProjectTaskItems,
  listTaskComments,
  moveTaskInProject,
  releaseTaskWork,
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
