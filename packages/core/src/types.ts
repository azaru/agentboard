import type pg from 'pg';

export type TaskState = string; // kebab-case logical state id

export interface Board {
  id: string;
  name: string;
  config: import('./config.js').BoardConfig;
  configYaml: string;
}

export interface Task {
  id: string;
  boardId: string;
  key: string;
  title: string;
  description: string;
  state: string;
  externalProvider: string | null;
  externalId: string | null;
  claimedBy: string | null;
  leaseExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Run {
  id: string;
  taskId: string;
  /** Joined from tasks table when available (listRuns). */
  task?: { key: string };
  workflow: string;
  dedupKey: string | null;
  status: RunStatus;
  worker: string | null;
  workflowConfig: unknown;
  output: unknown;
  error: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
}

export type RunStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'waiting_on_human' | 'cancelled';

export interface EventRow {
  id: string;
  occurredAt: Date;
  type: string;
  boardId: string | null;
  taskId: string | null;
  runId: string | null;
  actor: string;
  payload: Record<string, unknown>;
}

export interface ContextDoc {
  name: string;
  version: number;
  content: string;
  createdBy: string;
  createdAt: Date;
}

export interface Comment {
  id: string;
  taskId: string;
  author: string;
  body: string;
  externalId: string | null;
  createdAt: Date;
}

export type Db = pg.Pool | pg.PoolClient;
