// Re-export entire public API

export type { TaskState, Board, Task, Run, RunStatus, EventRow, ContextDoc, Comment, Db } from './types.js';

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
  createTask,
  getTask,
  getTaskByExternal,
  listTasks,
  moveTask,
  claimTask,
  claimNext,
  releaseTask,
  completeTask,
} from './tasks.js';

export { createRun, getRun, listRuns, startRun, finishRun } from './runs.js';

export { attachContext, getContext } from './context.js';

export { addComment, listComments } from './comments.js';

export { createApiKey, verifyToken } from './auth.js';

export {
  NotFoundError,
  ConflictError,
  InvalidTransitionError,
  ValidationError,
  MigrationNeededError,
} from './errors.js';

export { migrate } from './migrate.js';
