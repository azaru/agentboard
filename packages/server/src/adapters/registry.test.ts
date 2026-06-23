import { describe, expect, it } from 'vitest';
import type { CapabilityAdapter } from '@agentboard/core';
import {
  adapterProviderSummaries,
  adapterRegistry,
  createAdapterRegistry,
} from './registry.js';

function adapter(provider: string): CapabilityAdapter {
  return {
    provider,
    displayName: provider,
    kind: 'work_items',
    supportsProjectIntegration: true,
    capabilities: {
      workItems: { externalProvider: provider },
    },
  };
}

describe('adapter registry', () => {
  it('rejects duplicate providers', () => {
    expect(() => createAdapterRegistry([adapter('jira'), adapter('jira')]))
      .toThrow("Duplicate adapter provider 'jira'");
  });

  it('filters adapters by capability', () => {
    expect(adapterRegistry.withCapability('execution').map(item => item.provider))
      .toContain('polling-worker');
    expect(adapterRegistry.withCapability('documentation').map(item => item.provider))
      .toContain('confluence');
    expect(adapterRegistry.withCapability('contextSources').map(item => item.provider))
      .toContain('agentboard-context');
  });

  it('throws stable errors for missing capabilities', () => {
    expect(() => adapterRegistry.requireCapability('confluence', 'workItems'))
      .toThrow("Adapter 'confluence' does not support 'workItems'");
  });

  it('summarizes providers for API introspection', () => {
    const summaries = adapterProviderSummaries();
    expect(summaries.find(item => item.provider === 'jira')?.capabilities).toContain('workItems');
    expect(summaries.find(item => item.provider === 'polling-worker')).toMatchObject({
      kind: 'execution',
      supportsProjectIntegration: false,
    });
    expect(summaries.find(item => item.provider === 'agentboard-context')?.capabilities)
      .toContain('contextSources');
  });
});
