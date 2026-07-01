import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  collectRepoContext,
  renderRepoContext,
  repoContextHash,
  repoContextMetadata,
  resolveRepoContextConfig,
} from './repoContext.js';
import { configuredRunnerRepo, type RunnerConfig } from './config.js';

describe('repo context', () => {
  it('collects bounded read-only evidence from the selected runner repo only', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agentboard-repo-context-'));
    const api = repo(root, 'api');
    repo(root, 'web');
    mkdirSync(join(api, 'src'), { recursive: true });
    writeFileSync(join(api, 'package.json'), '{"name":"api"}', 'utf8');
    writeFileSync(join(api, 'src', 'server.ts'), 'export const api = true;', 'utf8');

    const entries = collectRepoContext(
      configuredRunnerRepo(runnerConfig(root)),
      resolveRepoContextConfig({ repo_context: true }),
    );

    expect(entries.map(entry => entry.repoKey)).toEqual(['default']);
    expect(entries[0]?.tree).toContain('src/server.ts');
    expect(entries[0]?.files[0]).toMatchObject({ path: 'package.json', content: '{"name":"api"}' });
    expect(renderRepoContext(entries)).toContain('### default');
    expect(repoContextHash(entries)).toEqual(expect.any(String));
    expect(repoContextMetadata(entries)).toMatchObject({
      hash: expect.any(String),
      repos: [
        expect.objectContaining({ repo: 'default', hash: expect.any(String) }),
      ],
    });
  });

  it('rejects repo_context repo hints instead of silently ignoring them', () => {
    expect(() => resolveRepoContextConfig({
      repo_context: { repos: ['web'], max_bytes_per_file: 4, max_total_bytes: 4 },
    })).toThrow(/repo_context\.repos is not supported in Phase 0/);
  });

  it('produces a stable combined hash independent of filesystem listing order', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agentboard-repo-context-'));
    const api = repo(root, 'api');
    mkdirSync(join(api, 'src'), { recursive: true });
    writeFileSync(join(api, 'src', 'z.ts'), 'export const z = true;', 'utf8');
    writeFileSync(join(api, 'src', 'a.ts'), 'export const a = true;', 'utf8');

    const cfg = resolveRepoContextConfig({ repo_context: true });
    const repoConfig = configuredRunnerRepo(runnerConfig(root));
    const first = collectRepoContext(repoConfig, cfg);
    const second = collectRepoContext(repoConfig, cfg);

    expect(first[0]?.tree).toEqual(['src/a.ts', 'src/z.ts']);
    expect(repoContextHash(first)).toEqual(repoContextHash(second));
  });
});

function repo(root: string, key: string): string {
  const path = join(root, key);
  mkdirSync(path, { recursive: true });
  return path;
}

function runnerConfig(root: string): RunnerConfig {
  return {
    url: 'http://agentboard.test',
    token: 'token',
    worker: 'runner',
    repo: join(root, 'api'),
    worktrees: join(root, 'wt-api'),
    poll_interval_seconds: 5,
    max_parallel: 1,
    timeoutSeconds: 3600,
    graceSeconds: 10,
    maxOutputBytes: 5_000_000,
    workflows: { clarify: { command: 'echo clarify' } },
    git,
  };
}

const git = {
  remote: 'origin',
  branchTemplate: 'agentboard/{taskKey}-{runId}',
  commitMessageTemplate: '{taskKey}: {taskTitle}',
  pushOnSuccess: false,
};
