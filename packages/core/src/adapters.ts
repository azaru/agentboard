import type {
  Comment,
  ContextDoc,
  ContextEvidence,
  DesignDecision,
  DocumentationSyncIssue,
  DocumentationDocument,
  DocumentationPublishJob,
  DocumentationSearchResult,
  EnabledProjectIntegration,
  EventRow,
  PrOpenJob,
  Run,
  Task,
} from './types.js';
import type { TaskMetadataAutomation } from './tasks.js';

export type AdapterKind =
  | 'work_items'
  | 'documentation'
  | 'source_control'
  | 'execution'
  | 'notification'
  | 'mixed';

export type AdapterCapabilityName = keyof AdapterCapabilities;

export interface AdapterArtifact {
  name: string;
  content: string;
  mimeType?: string;
}

export interface ArtifactPublishTaskContext {
  taskId: string;
  taskKey: string;
  taskTitle: string;
  projectId: string;
}

export interface ArtifactPublishPlan {
  publishKey: string;
  title: string;
  spaceKey: string;
  parentId?: string | null;
  labels?: string[];
}

export interface ArtifactPublishResult {
  externalId: string;
  spaceKey: string;
  title: string;
  url: string;
  labels?: string[];
  versionNumber?: number;
  sourceUpdatedAt?: Date | string | null;
  bodyStorage?: string;
  bodyMarkdown?: string;
  metadata?: Record<string, unknown>;
  publishKey?: string | null;
}

export interface RunHead {
  branch: string;
  sha: string;
  remoteUrl?: string;
  baseBranch?: string;
}

export interface PullRequestPlan {
  repository: string;
  baseBranch: string;
  headBranch: string;
  title: string;
  body: string;
}

export interface OpenPullRequestCapability {
  planPullRequest?(input: {
    task: ArtifactPublishTaskContext;
    integration: { id: string; config: Record<string, unknown> };
    head: RunHead;
    evidence: ContextEvidence[];
  }): PullRequestPlan | null;
  openPr?(input: {
    integration: EnabledProjectIntegration;
    job: PrOpenJob;
    credentials?: Record<string, unknown> | null;
    credentialsRef?: string | null;
  }): Promise<{ number: number; url: string }>;
}

export interface DiscoverCapability {
  discoverConfig(input: {
    config: Record<string, unknown>;
    credentials?: Record<string, unknown> | null;
  }): Promise<Record<string, unknown>> | Record<string, unknown>;
}

export interface IntegrationCatalogOption {
  value: string;
  label: string;
  detail?: string;
}

export interface IntegrationCatalogResult {
  resource: string;
  options: IntegrationCatalogOption[];
}

export interface CatalogCapability {
  listCatalog(input: {
    resource: string;
    params?: Record<string, unknown>;
    credentials?: Record<string, unknown> | null;
  }): Promise<IntegrationCatalogResult> | IntegrationCatalogResult;
}

export interface ExternalWorkScope {
  projectId: string;
  projectSlug: string;
  initialState: string;
}

export interface ExternalWorkItemSyncInput {
  provider: string;
  externalId: string;
  title: string;
  description?: string;
  state?: string;
  metadata?: {
    automation?: TaskMetadataAutomation;
  };
  scope: ExternalWorkScope;
  actor: string;
}

export interface DocumentationSyncDocumentInput {
  projectId: string;
  integrationId: string;
  externalId: string;
  spaceKey: string;
  title: string;
  url: string;
  labels?: string[];
  versionNumber?: number;
  sourceUpdatedAt?: Date | string | null;
  bodyStorage?: string;
  bodyMarkdown?: string;
  metadata?: Record<string, unknown>;
  publishKey?: string | null;
}

export interface ExternalWorkRuntime {
  upsert(input: ExternalWorkItemSyncInput): Promise<{ task: Task; action: 'created' | 'unchanged' }>;
  move(input: ExternalWorkItemSyncInput & { to: string; createState?: string }): Promise<{
    task: Task;
    action: 'created' | 'moved' | 'unchanged';
  }>;
  moveByKey(input: {
    scope: Pick<ExternalWorkScope, 'projectId'>;
    taskKey: string;
    to: string;
    actor: string;
  }): Promise<{ task: Task | null; action: 'moved' | 'unchanged' | 'task_not_found' }>;
  verificationGate(input: {
    scope: Pick<ExternalWorkScope, 'projectId'>;
    taskKey: string;
    runIdPrefix?: string | null;
  }): Promise<{
    task: Task | null;
    passed: boolean;
    reason: 'task_not_found'
      | 'verify_not_required'
      | 'missing_verification'
      | 'missing_run_verification'
      | 'verify_failed'
      | null;
    lastEventType: 'workflow.verify_passed' | 'workflow.verify_failed' | null;
  }>;
  alignState(input: ExternalWorkItemSyncInput & { to: string; createState?: string; forcedSource?: string }): Promise<{
    task: Task;
    action: 'created' | 'moved' | 'forced_aligned' | 'unchanged';
  }>;
  restore(input: { provider: string; externalId: string; scope: ExternalWorkScope; actor: string }): Promise<{
    task: Task | null;
    action: 'restored' | 'unchanged' | 'not_found';
  }>;
  delete(input: { provider: string; externalId: string; scope: ExternalWorkScope; actor: string }): Promise<{
    task: Task | null;
    action: 'deleted' | 'not_found';
  }>;
  list(input: { scope: Pick<ExternalWorkScope, 'projectId'>; provider: string }): Promise<Task[]>;
  recordEvent(input: {
    scope: Pick<ExternalWorkScope, 'projectId'>;
    actor: string;
    type?: string;
    taskId?: string;
    payload: Record<string, unknown>;
  }): Promise<void>;
}

export interface DocumentationSyncRuntime {
  upsert(input: DocumentationSyncDocumentInput): Promise<DocumentationDocument>;
  upsertDecision(input: {
    projectId: string;
    integrationId: string;
    externalId: string;
    key: string;
    title: string;
    status: 'proposed' | 'accepted' | 'superseded' | 'deprecated';
    decisionType: 'product' | 'architecture' | 'workflow' | 'adapter' | 'security' | 'operations';
    areaKeys: string[];
    context?: string;
    decision?: string;
    consequences?: string;
    constraints?: string;
    supersedesKey?: string | null;
    sourceUrl?: string | null;
    sourceVersionNumber?: number | null;
    sourceUpdatedAt?: Date | string | null;
    contentHash: string;
    actor?: string;
  }): Promise<DesignDecision>;
  markMissingDeleted(integrationId: string, activeExternalIds: string[]): Promise<number>;
  markMissingDecisionsDeleted(integrationId: string, activeExternalIds: string[]): Promise<number>;
  updateSyncState(
    integrationId: string,
    input: { cursor?: string | null; lastSourceUpdatedAt?: Date | string | null; metadata?: Record<string, unknown> }
  ): Promise<void>;
  recordIssue(input: {
    projectId: string;
    integrationId: string;
    externalId: string;
    sourceType: 'documentation' | 'decision';
    severity: 'warning' | 'error';
    message: string;
    details?: Record<string, unknown>;
  }): Promise<DocumentationSyncIssue>;
  resolveIssue(input: {
    integrationId: string;
    externalId: string;
    sourceType: 'documentation' | 'decision';
  }): Promise<void>;
  resolveStaleIssues(input: {
    integrationId: string;
    sourceType: 'documentation' | 'decision';
    activeExternalIdsWithIssues: string[];
  }): Promise<number>;
  recordEvent(input: {
    type: string;
    projectId?: string;
    taskId?: string;
    runId?: string;
    actor: string;
    payload: Record<string, unknown>;
  }): Promise<void>;
}

export interface SyncRuntime {
  transaction<T>(operation: (runtime: SyncRuntime) => Promise<T>): Promise<T>;
  workItems: ExternalWorkRuntime;
  comments: {
    addExternal(input: {
      provider: string;
      externalId: string;
      scope: ExternalWorkScope;
      author: string;
      body: string;
      externalCommentId?: string;
    }): Promise<{ task: Task | null; action: 'added' | 'deduplicated' | 'task_not_found' }>;
  };
  documentation: DocumentationSyncRuntime;
}

export interface WebhookRuntime {
  transaction<T>(operation: (runtime: WebhookRuntime) => Promise<T>): Promise<T>;
  credentials: {
    get(integrationId: string): Promise<Record<string, unknown> | null>;
  };
  deliveries: {
    record(provider: string, deliveryId: string): Promise<boolean>;
  };
  integrations: {
    listEnabledByProvider(provider: string): Promise<EnabledProjectIntegration[]>;
  };
  workItems: ExternalWorkRuntime;
  comments: {
    addExternal(input: {
      provider: string;
      externalId: string;
      scope: ExternalWorkScope;
      author: string;
      body: string;
      externalCommentId?: string;
    }): Promise<{ task: Task | null; action: 'added' | 'deduplicated' | 'task_not_found' }>;
  };
  jiraBoardMappings: {
    resolveProjectMappings(projectKey: string): Promise<Array<{
      projectId: string;
      projectSlug: string;
      initialState: string;
      integrationId: string;
      statusMap: Record<string, string>;
    }>>;
  };
}

export interface SyncCapability {
  sync(input: {
    runtime: SyncRuntime;
    integration: EnabledProjectIntegration;
    credentials?: Record<string, unknown> | null;
    actor: string;
  }): Promise<unknown>;
}

export interface WebhookRequest {
  body: unknown;
  headers: Record<string, string | string[] | undefined>;
  query: Record<string, string | string[] | undefined>;
}

export interface WebhookResponse {
  status?: number;
  body: unknown;
}

export interface WebhookCapability {
  method: 'POST';
  path: string;
  handle(input: {
    request: WebhookRequest;
    runtime: WebhookRuntime;
  }): Promise<WebhookResponse> | WebhookResponse;
}

export interface WorkItemSourceCapability {
  externalProvider: string;
  stateMapAliases?: string[];
  selectIntegration?(input: {
    task: Task;
    integrations: EnabledProjectIntegration[];
  }): EnabledProjectIntegration | null | undefined;
  transition?(input: {
    task: Task;
    from: string;
    to: string;
    integration: EnabledProjectIntegration;
    credentials?: Record<string, unknown> | null;
    credentialsRef?: string | null;
  }): Promise<{
    action: 'transitioned' | 'unchanged' | 'skipped';
    externalStatus?: string;
    reason?: string;
  }>;
}

export interface CommentMirrorCapability {
  canMirror(input: {
    task: Task | null;
    author: string;
  }): boolean | Promise<boolean>;
  selectIntegration?(input: {
    task: Task;
    integrations: EnabledProjectIntegration[];
  }): EnabledProjectIntegration | null | undefined;
  mirror(input: {
    task: Task;
    author: string;
    body: string;
    integration?: EnabledProjectIntegration | null;
    credentials?: Record<string, unknown> | null;
    credentialsRef?: string | null;
  }): Promise<void>;
}

export interface DocumentationCapability {
  storage: 'documentation_documents';
}

export interface ArtifactPublishCapability {
  planPublication?(input: {
    task: ArtifactPublishTaskContext;
    integration: { id: string; config: Record<string, unknown> };
    artifact: AdapterArtifact;
    runId: string;
    actor: string;
  }): ArtifactPublishPlan | null;
  publishJob?(input: {
    integration: EnabledProjectIntegration;
    job: DocumentationPublishJob;
    existingDocument?: DocumentationDocument | null;
    credentials?: Record<string, unknown> | null;
  }): Promise<ArtifactPublishResult>;
}

export interface AdapterRuntime {
  docs: {
    search(input: { projectId: string; query?: string; limit?: number }): Promise<DocumentationSearchResult[]>;
  };
  tasks: {
    findSimilar(input: { projectId: string; task: Task; query: string; limit: number }): Promise<ContextEvidence[]>;
  };
  decisions: {
    search(input: {
      projectId: string;
      query?: string;
      areas?: string[];
      status?: 'proposed' | 'accepted' | 'superseded' | 'deprecated';
      limit?: number;
    }): Promise<DesignDecision[]>;
  };
  events: {
    append(input: {
      type: string;
      projectId?: string;
      taskId?: string;
      runId?: string;
      actor?: string;
      payload?: Record<string, unknown>;
    }): Promise<EventRow>;
  };
  credentials: {
    get(integrationId: string): Promise<Record<string, unknown> | null>;
  };
  cache: {
    get(input: {
      projectId: string;
      sourceKey: string;
      subjectType: string;
      subjectId: string;
      provider: string;
      contentHash: string;
      allowStale?: boolean;
    }): Promise<ContextEvidence[] | null>;
    set(input: {
      projectId: string;
      sourceKey: string;
      subjectType: string;
      subjectId: string;
      provider: string;
      contentHash: string;
      evidence: ContextEvidence[];
      ttlSeconds: number;
      metadata?: Record<string, unknown>;
    }): Promise<void>;
  };
}

export interface ContextSourceCapability {
  sourceKeys: string[];
  supports?(input: {
    source: string;
    integration?: EnabledProjectIntegration | null;
    workflowConfig?: unknown;
  }): boolean;
  gather(input: {
    runtime: AdapterRuntime;
    projectId: string;
    task: Task;
    run: Run;
    source: string;
    query: string;
    limit: number;
    workflowConfig: unknown;
    agentProfileSnapshot: unknown;
    contextDocs: ContextDoc[];
    comments: Comment[];
    previousRuns: Run[];
    integration?: EnabledProjectIntegration | null;
    credentials?: Record<string, unknown> | null;
  }): Promise<ContextEvidence[]>;
}

export interface ExecutionCapability {
  protocol: 'polling';
  routes: string[];
}

export interface AdapterCapabilities {
  discover?: DiscoverCapability;
  catalog?: CatalogCapability;
  sync?: SyncCapability;
  webhooks?: WebhookCapability;
  workItems?: WorkItemSourceCapability;
  comments?: CommentMirrorCapability;
  documentation?: DocumentationCapability;
  artifacts?: ArtifactPublishCapability;
  pullRequests?: OpenPullRequestCapability;
  contextSources?: ContextSourceCapability;
  execution?: ExecutionCapability;
}

export interface CapabilityAdapter {
  provider: string;
  displayName: string;
  kind: AdapterKind;
  supportsProjectIntegration: boolean;
  capabilities: AdapterCapabilities;
}

export function readStateMap(
  config: Record<string, unknown>,
  aliases: string[] = []
): Record<string, string> {
  const keys = ['stateMap', ...aliases];
  for (const key of keys) {
    const value = config[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const result: Record<string, string> = {};
      for (const [externalState, logicalState] of Object.entries(value)) {
        if (typeof logicalState === 'string') result[externalState] = logicalState;
      }
      return result;
    }
  }
  return {};
}

export function capabilityNames(adapter: CapabilityAdapter): AdapterCapabilityName[] {
  return Object.entries(adapter.capabilities)
    .filter(([, capability]) => capability !== undefined)
    .map(([name]) => name as AdapterCapabilityName);
}
