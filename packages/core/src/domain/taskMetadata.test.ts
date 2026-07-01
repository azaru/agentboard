import { describe, expect, it } from 'vitest';
import {
  normalizeTaskMetadata,
  taskMetadataFilterErrors,
} from './taskMetadata.js';

describe('task metadata domain', () => {
  it('normalizes automation metadata without persistence dependencies', () => {
    expect(normalizeTaskMetadata({
      automation: {
        autoImplement: true,
        source: {
          provider: ' jira ',
          kind: ' label ',
          value: ' agentboard:auto-implement ',
        },
      },
    })).toEqual({
      metadata: {
        automation: {
          autoImplement: true,
          source: {
            provider: 'jira',
            kind: 'label',
            value: 'agentboard:auto-implement',
          },
        },
      },
      errors: [],
    });
  });

  it('rejects removed routing metadata', () => {
    expect(normalizeTaskMetadata({
      repo: 'web',
      taskType: 'feature',
      components: ['api'],
    }).errors).toEqual([
      'metadata.repo is not an allowed key',
      'metadata.taskType is not an allowed key',
      'metadata.components is not an allowed key',
    ]);
  });

  it('validates auto-claim metadata filters without SQL knowledge', () => {
    expect(taskMetadataFilterErrors({ automation: { autoImplement: true } })).toEqual([]);
    expect(taskMetadataFilterErrors({
      automation: { autoImplement: false },
    } as never)).toEqual(['metadata_filter.automation.autoImplement must be true']);
    expect(taskMetadataFilterErrors({
      automation: { autoImplement: true, extra: true },
    } as never)).toEqual(['metadata_filter.automation.extra is not an allowed key']);
  });
});
