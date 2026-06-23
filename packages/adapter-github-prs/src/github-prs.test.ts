import { describe, expect, it } from 'vitest';
import { computeSignature, githubPrsAdapter } from './index.js';

describe('github prs webhook capability', () => {
  it('exposes a server-registered webhook handler contract', () => {
    expect(githubPrsAdapter.capabilities.webhooks).toMatchObject({
      method: 'POST',
      path: '/v1/webhooks/github/prs',
    });
    expect(githubPrsAdapter.capabilities.webhooks?.handle).toBeTypeOf('function');
  });
});

describe('computeSignature', () => {
  it('creates GitHub sha256 webhook signatures', () => {
    expect(computeSignature('secret', '{"ok":true}')).toMatch(/^sha256=[a-f0-9]{64}$/);
  });
});

describe('github prs comment mirror capability', () => {
  it('selects integration by repository without DB access', () => {
    const task = {
      externalProvider: 'github_prs',
      externalId: 'acme/app#42',
    } as never;
    const integration = {
      id: 'github-app',
      config: { repository: 'acme/app' },
      project: { id: 'project-1' },
    };
    const other = {
      id: 'github-other',
      config: { repository: 'acme/other' },
      project: { id: 'project-1' },
    };

    expect(githubPrsAdapter.capabilities.comments?.selectIntegration?.({
      task,
      integrations: [other, integration] as never,
    })?.id).toBe('github-app');
  });
});
