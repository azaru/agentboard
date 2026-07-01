import { describe, expect, it } from 'vitest';
import {
  IntegrationCatalogOptionSchema,
  ProjectIntegrationCatalogInputSchema,
  ProjectIntegrationCatalogResultSchema,
  ProjectIntegrationDiscoverInputSchema,
  ProjectIntegrationDiscoveryResultSchema,
} from './projectIntegrations.js';

describe('ProjectIntegrationDiscoverInputSchema', () => {
  it('parses nullable credentials and optional config', () => {
    const input = ProjectIntegrationDiscoverInputSchema.parse({
      provider: 'jira',
      credentials: null,
    });

    expect(input).toEqual({
      provider: 'jira',
      credentials: null,
    });
  });

  it('reports a clear provider requirement', () => {
    const parsed = ProjectIntegrationDiscoverInputSchema.safeParse({});

    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0]?.message).toBe('provider is required');
  });
});

describe('ProjectIntegrationDiscoveryResultSchema', () => {
  it('parses the public discovery payload', () => {
    const result = ProjectIntegrationDiscoveryResultSchema.parse({
      provider: 'confluence',
      config: {
        baseUrl: 'https://example.atlassian.net',
        spaceKey: 'ENG',
      },
      warnings: ['spaceKey was inferred from the selected parent page'],
    });

    expect(result.warnings).toEqual([
      'spaceKey was inferred from the selected parent page',
    ]);
  });
});

describe('ProjectIntegrationCatalogInputSchema', () => {
  it('parses params and nullable credentials', () => {
    const input = ProjectIntegrationCatalogInputSchema.parse({
      provider: 'confluence',
      resource: 'spaces',
      params: {
        spaceKey: 'ENG',
      },
      credentials: null,
    });

    expect(input.params).toEqual({ spaceKey: 'ENG' });
    expect(input.credentials).toBeNull();
  });

  it('reports a clear resource requirement', () => {
    const parsed = ProjectIntegrationCatalogInputSchema.safeParse({
      provider: 'confluence',
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0]?.message).toBe('resource is required');
  });
});

describe('IntegrationCatalogOptionSchema', () => {
  it('allows detail to be omitted', () => {
    const option = IntegrationCatalogOptionSchema.parse({
      value: '10001',
      label: 'Engineering',
    });

    expect(option).toEqual({
      value: '10001',
      label: 'Engineering',
    });
  });
});

describe('ProjectIntegrationCatalogResultSchema', () => {
  it('parses the public catalog payload', () => {
    const result = ProjectIntegrationCatalogResultSchema.parse({
      provider: 'jira',
      resource: 'projects',
      options: [
        {
          value: 'ENG',
          label: 'Engineering',
          detail: 'ENG',
        },
        {
          value: 'OPS',
          label: 'Operations',
        },
      ],
    });

    expect(result.options[0]?.detail).toBe('ENG');
    expect(result.options[1]?.detail).toBeUndefined();
  });
});
