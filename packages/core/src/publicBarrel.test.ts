import { describe, expect, it } from 'vitest';
import * as core from './index.js';

describe('core public barrel', () => {
  it('exposes only canonical project/auth/product-reset application APIs', () => {
    expect(typeof core.createProjectWithIntegrations).toBe('function');
    expect(typeof core.createProjectIntegrationSettings).toBe('function');
    expect(typeof core.createApiKey).toBe('function');
    expect(typeof core.createProductResetApplicationService).toBe('function');
    expect('listProjectTemplates' in core).toBe(false);
    expect('discoverProjectIntegrationSettings' in core).toBe(false);
  });
});
