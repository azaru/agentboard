import type { Db, DocumentationPublishJob, EnabledProjectIntegration, Task } from './types.js';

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

export interface DiscoverCapability {
  discoverConfig(input: {
    config: Record<string, unknown>;
    credentials?: Record<string, unknown> | null;
  }): Promise<Record<string, unknown>> | Record<string, unknown>;
}

export interface SyncCapability {
  sync(input: {
    db: Db;
    integration: EnabledProjectIntegration;
    credentials?: Record<string, unknown> | null;
    actor: string;
  }): Promise<unknown>;
}

export interface WebhookCapability {
  registerRoutes(input: {
    app: unknown;
    db: Db;
  }): Promise<void> | void;
}

export interface WorkItemSourceCapability {
  externalProvider: string;
  stateMapAliases?: string[];
}

export interface CommentMirrorCapability {
  canMirror(input: {
    task: Task | null;
    author: string;
  }): boolean | Promise<boolean>;
  mirror(input: {
    db: Db;
    task: Task;
    author: string;
    body: string;
  }): Promise<void>;
}

export interface DocumentationCapability {
  storage: 'documentation_documents';
}

export interface ArtifactPublishCapability {
  enqueuePublishJobs(input: {
    db: Db;
    taskKey: string;
    runId: string;
    artifacts: AdapterArtifact[];
    actor: string;
  }): Promise<DocumentationPublishJob[]>;
  processPublishJobs?(input: {
    db: Db;
    integration: EnabledProjectIntegration;
    credentials?: Record<string, unknown> | null;
    actor: string;
    limit?: number;
  }): Promise<unknown>;
}

export interface ExecutionCapability {
  protocol: 'polling';
  routes: string[];
}

export interface AdapterCapabilities {
  discover?: DiscoverCapability;
  sync?: SyncCapability;
  webhooks?: WebhookCapability;
  workItems?: WorkItemSourceCapability;
  comments?: CommentMirrorCapability;
  documentation?: DocumentationCapability;
  artifacts?: ArtifactPublishCapability;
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
