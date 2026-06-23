import {
  capabilityNames,
  type AdapterCapabilityName,
  type CapabilityAdapter,
} from '@agentboard/core';
import { confluenceAdapter } from '@agentboard/adapter-confluence';
import { githubPrsAdapter } from '@agentboard/adapter-github-prs';
import { jiraAdapter } from '@agentboard/adapter-jira';
import { agentboardContextAdapter } from './agentboard-context.js';

export const pollingWorkerExecutionAdapter: CapabilityAdapter = {
  provider: 'polling-worker',
  displayName: 'Polling Worker',
  kind: 'execution',
  supportsProjectIntegration: false,
  capabilities: {
    execution: {
      protocol: 'polling',
      routes: [
        'GET /v1/runs?status=pending',
        'POST /v1/runs/:id/start',
        'GET /v1/runs/:id/work-item',
        'POST /v1/runs/:id/finish',
      ],
    },
  },
};

export class AdapterRegistry {
  private readonly byProvider = new Map<string, CapabilityAdapter>();

  constructor(private readonly adapters: CapabilityAdapter[]) {
    for (const adapter of adapters) {
      if (this.byProvider.has(adapter.provider)) {
        throw new Error(`Duplicate adapter provider '${adapter.provider}'`);
      }
      this.byProvider.set(adapter.provider, adapter);
    }
  }

  all(): CapabilityAdapter[] {
    return [...this.adapters];
  }

  get(provider: string): CapabilityAdapter | undefined {
    return this.byProvider.get(provider);
  }

  withCapability(capability: AdapterCapabilityName): CapabilityAdapter[] {
    return this.adapters.filter(adapter => adapter.capabilities[capability] !== undefined);
  }

  requireCapability(provider: string, capability: AdapterCapabilityName): CapabilityAdapter {
    const adapter = this.get(provider);
    if (!adapter) throw new Error(`Adapter '${provider}' is not registered`);
    if (!adapter.capabilities[capability]) {
      throw new Error(`Adapter '${provider}' does not support '${capability}'`);
    }
    return adapter;
  }
}

export function createAdapterRegistry(adapters: CapabilityAdapter[]): AdapterRegistry {
  return new AdapterRegistry(adapters);
}

export const adapterRegistry = createAdapterRegistry([
  agentboardContextAdapter,
  jiraAdapter,
  githubPrsAdapter,
  confluenceAdapter,
  pollingWorkerExecutionAdapter,
]);

export function getAdapter(provider: string): CapabilityAdapter | undefined {
  return adapterRegistry.get(provider);
}

export function adaptersWithCapability(capability: AdapterCapabilityName): CapabilityAdapter[] {
  return adapterRegistry.withCapability(capability);
}

export function requireCapability(provider: string, capability: AdapterCapabilityName): CapabilityAdapter {
  return adapterRegistry.requireCapability(provider, capability);
}

export function adapterProviderSummaries(): Array<{
  provider: string;
  displayName: string;
  kind: string;
  supportsProjectIntegration: boolean;
  capabilities: AdapterCapabilityName[];
}> {
  return adapterRegistry.all().map(adapter => ({
    provider: adapter.provider,
    displayName: adapter.displayName,
    kind: adapter.kind,
    supportsProjectIntegration: adapter.supportsProjectIntegration,
    capabilities: capabilityNames(adapter),
  }));
}
