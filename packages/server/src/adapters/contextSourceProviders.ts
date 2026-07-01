import type {
  CapabilityAdapter,
  ContextSourceProvider,
} from '@agentboard/core';

export function contextSourceProviders(adapters: CapabilityAdapter[]): ContextSourceProvider[] {
  return adapters.flatMap(adapter => {
    const contextSources = adapter.capabilities.contextSources;
    return contextSources
      ? [{
        provider: adapter.provider,
        supportsProjectIntegration: adapter.supportsProjectIntegration,
        sourceKeys: contextSources.sourceKeys,
        supports: contextSources.supports,
        gather: contextSources.gather,
      }]
      : [];
  });
}
