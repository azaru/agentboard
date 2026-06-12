# Core package public API (internal contract)

`@agentboard/core` exports everything the server/adapters need. Server and adapter agents code against THIS surface; core implements it exactly. All db functions take a `pg.Pool | pg.PoolClient` as first arg (`Db` type alias) so callers control transactions.

```ts
// index.ts re-exports all of the below

// types.ts
export type TaskState = string; // kebab-case logical state id
export interface Board { id: string; name: string; config: BoardConfig; configYaml: string }
export interface Task { id: string; boardId: string; key: string; title: string; description: string;
  state: string; externalProvider: string | null; externalId: string | null;
  claimedBy: string | null; leaseExpiresAt: Date | null; createdAt: Date; updatedAt: Date }
export interface Run { id: string; taskId: string; workflow: string; dedupKey: string | null;
  status: RunStatus; worker: string | null; workflowConfig: unknown; output: unknown;
  error: string | null; startedAt: Date | null; finishedAt: Date | null; createdAt: Date }
export type RunStatus = 'pending'|'running'|'succeeded'|'failed'|'waiting_on_human'|'cancelled';
export interface EventRow { id: string; occurredAt: Date; type: string; boardId: string | null;
  taskId: string | null; runId: string | null; actor: string; payload: Record<string, unknown> }
export interface ContextDoc { name: string; version: number; content: string; createdBy: string; createdAt: Date }
export interface Comment { id: string; taskId: string; author: string; body: string; externalId: string | null; createdAt: Date }
export type Db = pg.Pool | pg.PoolClient;

// config.ts — DSL
export interface BoardConfig { name: string; initialState: string; doneState: string;
  states: Record<string, StateConfig>; adapters?: { jira?: JiraAdapterConfig } }
export interface StateConfig { onEnter?: { runWorkflow?: string; workflowConfig?: Record<string, unknown>;
  mode?: 'queue'; workers?: ('human'|'agent')[] };
  exit?: { requires?: 'human_approve' | { checklist: string[] }; to?: string }; transitions?: string[] }
export interface JiraAdapterConfig { project: string; statusMap: Record<string, string> }
export interface ValidationResult { valid: boolean; errors: string[]; warnings: string[]; config?: BoardConfig }
export function parseConfig(yamlSource: string): ValidationResult;   // parse + schema + graph checks (see dsl.md)
export function allowedTransitions(config: BoardConfig, fromState: string): string[] | 'any';

// db.ts
export function createPool(databaseUrl?: string): pg.Pool; // default env DATABASE_URL
export function withTransaction<T>(pool: pg.Pool, fn: (tx: pg.PoolClient) => Promise<T>): Promise<T>;

// events.ts
export function appendEvent(db: Db, e: { type: string; boardId?: string; taskId?: string; runId?: string;
  actor?: string; payload?: Record<string, unknown> }): Promise<EventRow>;
export function listEvents(db: Db, f: { sinceId?: string; taskId?: string; type?: string; limit?: number }): Promise<EventRow[]>;

// boards.ts
export function applyBoardConfig(db: Db, yamlSource: string,
  migrate?: Record<string, string>): Promise<{ board: Board; warnings: string[] }>; // throws ValidationError / MigrationNeededError
export function getBoard(db: Db, name: string): Promise<Board | null>;
export function listBoards(db: Db): Promise<Board[]>;

// tasks.ts — every mutation appends its event(s) and runs the trigger policy itself
export function createTask(db: Db, t: { board: string; title: string; description?: string; state?: string;
  externalProvider?: string; externalId?: string; actor?: string }): Promise<Task>;
export function getTask(db: Db, key: string): Promise<Task | null>;
export function getTaskByExternal(db: Db, provider: string, externalId: string): Promise<Task | null>;
export function listTasks(db: Db, f: { board?: string; state?: string; claimedBy?: string }): Promise<Task[]>;
export function moveTask(db: Db, key: string, to: string, actor: string): Promise<Task>; // InvalidTransitionError
export function claimTask(db: Db, key: string, worker: string, ttlSeconds?: number): Promise<Task>; // ConflictError
export function claimNext(db: Db, board: string, state: string, worker: string, ttlSeconds?: number): Promise<Task | null>;
export function releaseTask(db: Db, key: string, worker: string): Promise<Task>;
export function completeTask(db: Db, key: string, actor: string, output?: unknown): Promise<Task>;

// runs.ts
export function createRun(db: Db, r: { taskKey: string; workflow: string; workflowConfig?: unknown;
  dedupKey?: string; actor?: string }): Promise<Run | null>; // null on dedup conflict
export function getRun(db: Db, id: string): Promise<Run | null>;
export function listRuns(db: Db, f: { status?: RunStatus; workflow?: string; taskKey?: string; limit?: number }): Promise<Run[]>;
export function startRun(db: Db, id: string, worker: string): Promise<Run>; // ConflictError if not pending
export function finishRun(db: Db, id: string, r: { status: 'succeeded'|'failed'|'waiting_on_human';
  output?: unknown; error?: string }): Promise<Run>;

// context.ts / comments.ts
export function attachContext(db: Db, taskKey: string, doc: { name: string; content: string; createdBy: string }): Promise<ContextDoc>;
export function getContext(db: Db, taskKey: string): Promise<ContextDoc[]>; // latest version per name
export function addComment(db: Db, taskKey: string, c: { author: string; body: string; externalId?: string }): Promise<Comment | null>; // null = external_id dedup hit
export function listComments(db: Db, taskKey: string): Promise<Comment[]>;

// auth.ts
export function createApiKey(db: Db, name: string, role: 'admin'|'worker'|'adapter'): Promise<{ id: string; token: string }>;
export function verifyToken(db: Db, token: string): Promise<{ id: string; name: string; role: string } | null>;
  // includes AGENTBOARD_DEV_TOKEN bootstrap fallback when table empty

// errors.ts
export class NotFoundError extends Error {}
export class ConflictError extends Error {}
export class InvalidTransitionError extends Error {}
export class ValidationError extends Error { errors: string[] }
export class MigrationNeededError extends Error { orphanedStates: Record<string, number> } // state -> task count

// migrate.ts — also a runnable entrypoint (node dist/migrate.js)
export function migrate(databaseUrl?: string): Promise<string[]>; // returns applied filenames
```

Internal (not exported): trigger policy `onStateEntered(tx, task, stateChangedEventId)` and `onCommentAdded(tx, task, commentEventId)` per docs/api.md §Trigger policy — called inside the same transaction as the mutation that fired them.
