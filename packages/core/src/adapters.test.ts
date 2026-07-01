import { describe, expect, it } from 'vitest';
import { capabilityNames, type CapabilityAdapter } from './index.js';
import { readStateMap } from './adapters.js';

describe('adapter helpers', () => {
  it('reads canonical stateMap before provider aliases', () => {
    expect(readStateMap({
      stateMap: { Open: 'ready' },
      statusMap: { Open: 'provider-alias' },
    }, ['statusMap'])).toEqual({ Open: 'ready' });
  });

  it('uses provider-specific state map aliases', () => {
    expect(readStateMap({
      listMap: { Inbox: 'intake' },
    }, ['statusMap', 'listMap'])).toEqual({ Inbox: 'intake' });
  });

  it('reports adapter capability names', () => {
    const adapter: CapabilityAdapter = {
      provider: 'test',
      displayName: 'Test',
      kind: 'mixed',
      supportsProjectIntegration: true,
      capabilities: {
        discover: { discoverConfig: ({ config }) => config },
        workItems: { externalProvider: 'test' },
        contextSources: {
          sourceKeys: ['similar_tasks'],
          gather: async () => [],
        },
      },
    };
    expect(capabilityNames(adapter).sort()).toEqual(['contextSources', 'discover', 'workItems']);
  });
});
