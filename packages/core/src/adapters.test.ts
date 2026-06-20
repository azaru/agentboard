import { describe, expect, it } from 'vitest';
import { capabilityNames, readStateMap, type CapabilityAdapter } from './index.js';

describe('adapter helpers', () => {
  it('reads canonical stateMap before provider aliases', () => {
    expect(readStateMap({
      stateMap: { Open: 'ready' },
      statusMap: { Open: 'legacy' },
    }, ['statusMap'])).toEqual({ Open: 'ready' });
  });

  it('falls back to provider-specific state map aliases', () => {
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
      },
    };
    expect(capabilityNames(adapter).sort()).toEqual(['discover', 'workItems']);
  });
});
