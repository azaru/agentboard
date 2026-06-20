// Re-export entire public API

export type {
  TaskState,
  Board,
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
  DocumentationDocument,
  DocumentationSearchResult,
  DocumentationPublishJob,
  DocumentationPublishJobStatus,
  Db,
} from './types.js';

export type {
  AdapterArtifact,
  AdapterCapabilities,
  AdapterCapabilityName,
  AdapterKind,
  ArtifactPublishCapability,
  CapabilityAdapter,
  CommentMirrorCapability,
  DiscoverCapability,
  DocumentationCapability,
  ExecutionCapability,
  SyncCapability,
  WebhookCapability,
  WorkItemSourceCapability,
} from './adapters.js';
export { capabilityNames, readStateMap } from './adapters.js';

export type {
  BoardConfig,
  StateConfig,
  JiraAdapterConfig,
  ValidationResult,
} from './config.js';
export { parseConfig, allowedTransitions } from './config.js';

export { createPool, withTransaction } from './db.js';

export { appendEvent, listEvents } from './events.js';

export { applyBoardConfig, getBoard, listBoards } from './boards.js';

export {
  createProject,
  createProjectIntegration,
  ensureDefaultProjectForBoard,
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
  createAgentProfile,
  ensureDefaultAgentProfiles,
  fallbackAgentProfileSnapshot,
  listAgentProfiles,
  resolveAgentProfileForTask,
  snapshotAgentProfile,
  updateAgentProfile,
} from './agentProfiles.js';

export {
  createTask,
  getTask,
  getTaskByExternal,
  listTasks,
  moveTask,
  claimTask,
  claimNext,
  releaseTask,
  completeTask,
  markTaskExternalDeleted,
  restoreTaskExternal,
} from './tasks.js';

export { createRun, getRun, listRuns, startRun, finishRun } from './runs.js';

export { attachContext, getContext } from './context.js';

export { addComment, listComments } from './comments.js';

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
  ValidationError,
  MigrationNeededError,
} from './errors.js';

export { migrate } from './migrate.js';
