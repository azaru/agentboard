import { afterEach, describe, expect, it } from 'vitest';

import {
  parseProductResetRunnerConfig,
} from './config.js';

const base = {
  url: 'https://agentboard.example.test',
  projectId: 'project-1',
  token: 'runner-secret',
  runnerId: 'runner-1',
  runnerKey: 'runner-key',
  command: 'agent-binary',
  args: ['--stdio'],
  mappings: { payments: '/workspaces/payments' },
};

describe('product-reset runner config', () => {
  afterEach(() => {
    delete process.env.AGENTBOARD_TOKEN;
  });

  it('parses strict command, lease and local mapping configuration', () => {
    const config = parseProductResetRunnerConfig(base);
    expect(config.command).toBe('agent-binary');
    expect(config.args).toEqual(['--stdio']);
    expect(config.mappings).toEqual({ payments: '/workspaces/payments' });
    expect(config.leaseSeconds).toBe(300);
    expect(config.heartbeatSeconds).toBe(30);
  });

  it('takes the token from the environment when config omits it', () => {
    process.env.AGENTBOARD_TOKEN = 'env-secret';
    const config = parseProductResetRunnerConfig({ ...base, token: undefined });
    expect(config.token).toBe('env-secret');
  });

  it('rejects unknown keys, relative/duplicate local mappings and unsafe timing', () => {
    expect(() => parseProductResetRunnerConfig({ ...base, unexpected: true })).toThrow(/unknown/);
    expect(() => parseProductResetRunnerConfig({ ...base, mappings: { a: './repo' } })).toThrow(/absolute/);
    expect(() => parseProductResetRunnerConfig({
      ...base,
      mappings: { a: '/workspaces/repo', b: '/workspaces/repo' },
    })).toThrow(/unique/);
    expect(() => parseProductResetRunnerConfig({ ...base, heartbeatSeconds: 300 })).toThrow(/heartbeatSeconds/);
  });

  it('validates capability kinds, stages and object keys through the contract schema', () => {
    expect(() => parseProductResetRunnerConfig({
      ...base,
      capabilities: [{ kind: 'unknown', stages: ['business_refinement'] }],
    })).toThrow(/capabilities/);
    expect(() => parseProductResetRunnerConfig({
      ...base,
      capabilities: [{ kind: 'collaborative_edit', stages: ['implementation'] }],
    })).toThrow(/capabilities/);
    expect(() => parseProductResetRunnerConfig({
      ...base,
      capabilities: [{ kind: 'collaborative_edit', stages: ['business_refinement'], extra: true }],
    })).toThrow(/capabilities/);
  });
});
