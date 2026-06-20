import type pg from 'pg';

export type TaskState = string; // kebab-case logical state id

export interface Board {
  id: string;
  name: string;
  config: import('./config.js').BoardConfig;
  configYaml: string;
}

export interface Organization {
  id: string;
  slug: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectTemplate {
  key: string;
  name: string;
  description: string;
  defaultConfig: import('./config.js').BoardConfig;
}

export interface Project {
  id: string;
  organizationId: string;
  boardId: string;
  boardName: string;
  name: string;
  slug: string;
  templateKey: string | null;
  config: import('./config.js').BoardConfig;
  configYaml: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectIntegration {
  id: string;
  projectId: string;
  provider: string;
  name: string;
  config: Record<string, unknown>;
  credentialsRef: string | null;
  hasCredentials: boolean;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type AgentExecutorType = 'remote_worker' | 'managed';

export interface AgentProfile {
  id: string;
  projectId: string;
  key: string;
  name: string;
  capability: string;
  executorType: AgentExecutorType;
  executorKey: string;
  executorConfig: Record<string, unknown>;
  promptTemplate: string;
  modelConfig: Record<string, unknown>;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AgentProfileSnapshot {
  id: string | null;
  key: string;
  name: string;
  capability: string;
  executorType: AgentExecutorType;
  executorKey: string;
  executorConfig: Record<string, unknown>;
  promptTemplate: string;
  modelConfig: Record<string, unknown>;
}

export interface EnabledProjectIntegration extends ProjectIntegration {
  project: {
    id: string;
    slug: string;
    name: string;
    organizationId: string;
  };
  board: {
    id: string;
    name: string;
    config: import('./config.js').BoardConfig;
  };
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
  externalDeletedAt: Date | null;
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
  agentProfileId: string | null;
  agentProfileSnapshot: AgentProfileSnapshot | Record<string, unknown>;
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

export interface DocumentationDocument {
  id: string;
  projectId: string;
  integrationId: string;
  externalId: string;
  spaceKey: string;
  title: string;
  url: string;
  labels: string[];
  versionNumber: number;
  sourceUpdatedAt: Date | null;
  bodyStorage: string;
  bodyMarkdown: string;
  metadata: Record<string, unknown>;
  deletedAt: Date | null;
  publishKey: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DocumentationSearchResult {
  id: string;
  title: string;
  url: string;
  spaceKey: string;
  score: number;
  content: string;
}

export type DocumentationPublishJobStatus = 'pending' | 'running' | 'succeeded' | 'failed';

export interface DocumentationPublishJob {
  id: string;
  projectId: string;
  integrationId: string;
  runId: string | null;
  taskId: string | null;
  artifactName: string;
  artifactContent: string;
  artifactMimeType: string | null;
  publishKey: string;
  title: string;
  spaceKey: string;
  parentId: string | null;
  labels: string[];
  status: DocumentationPublishJobStatus;
  attempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  confluencePageId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type Db = pg.Pool | pg.PoolClient;
