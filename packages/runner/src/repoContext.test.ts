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
import type { RunnerConfig } from './config.js';
import type { TechnicalScope } from './technicalScope.js';

describe('repo context', () => {
  it('collects bounded read-only evidence from configured repos', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agentboard-repo-context-'));
    const api = repo(root, 'api');
    const web = repo(root, 'web');
    mkdirSync(join(api, 'src'), { recursive: true });
    writeFileSync(join(api, 'package.json'), '{"name":"api"}', 'utf8');
    writeFileSync(join(api, 'src', 'server.ts'), 'export const api = true;', 'utf8');
    writeFileSync(join(web, 'README.md'), '# Web\n', 'utf8');

    const entries = collectRepoContext(
      runnerConfig(root),
      resolveRepoContextConfig({ repo_context: true }),
      undefined,
      'api',
    );

    expect(entries.map(entry => entry.repoKey)).toEqual(['api', 'web']);
    expect(entries[0]?.tree).toContain('src/server.ts');
    expect(entries[0]?.files[0]).toMatchObject({ path: 'package.json', content: '{"name":"api"}' });
    expect(renderRepoContext(entries)).toContain('### api');
    expect(repoContextHash(entries)).toEqual(expect.any(String));
    expect(repoContextMetadata(entries)).toMatchObject({
      hash: expect.any(String),
      repos: [
        expect.objectContaining({ repo: 'api', hash: expect.any(String) }),
        expect.objectContaining({ repo: 'web', hash: expect.any(String) }),
      ],
    });
  });

  it('uses technical-scope repos when no explicit repo_context repos are configured', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agentboard-repo-context-'));
    repo(root, 'api');
    repo(root, 'web');

    const entries = collectRepoContext(
      runnerConfig(root),
      resolveRepoContextConfig({ repo_context: true }),
      technicalScope(['web']),
      'api',
    );

    expect(entries.map(entry => entry.repoKey)).toEqual(['web']);
  });

  it('honors explicit repos and file byte limits', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agentboard-repo-context-'));
    const api = repo(root, 'api');
    repo(root, 'web');
    writeFileSync(join(api, 'README.md'), '0123456789abcdef', 'utf8');

    const entries = collectRepoContext(
      runnerConfig(root),
      resolveRepoContextConfig({ repo_context: { repos: ['api'], max_bytes_per_file: 4, max_total_bytes: 4 } }),
      undefined,
      'api',
    );

    expect(entries).toHaveLength(1);
    expect(entries[0]?.files).toEqual([
      { path: 'README.md', content: '0123', truncated: true },
    ]);
  });

  it('falls back to the selected repo for legacy single-repo runner configs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agentboard-repo-context-'));
    const api = repo(root, 'api');
    writeFileSync(join(api, 'package.json'), '{"name":"api"}', 'utf8');
    const config = runnerConfig(root);
    delete config.repos;

    const entries = collectRepoContext(
      config,
      resolveRepoContextConfig({ repo_context: true }),
      undefined,
      'api',
    );

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      repoKey: 'api',
      files: [{ path: 'package.json', content: '{"name":"api"}', truncated: false }],
    });
  });

  it('produces a stable combined hash independent of filesystem listing order', async () => {
    const root = await mkdtemp(join(tmpdir(), 'agentboard-repo-context-'));
    const api = repo(root, 'api');
    mkdirSync(join(api, 'src'), { recursive: true });
    writeFileSync(join(api, 'src', 'z.ts'), 'export const z = true;', 'utf8');
    writeFileSync(join(api, 'src', 'a.ts'), 'export const a = true;', 'utf8');

    const cfg = resolveRepoContextConfig({ repo_context: { repos: ['api'] } });
    const first = collectRepoContext(runnerConfig(root), cfg, undefined, 'api');
    const second = collectRepoContext(runnerConfig(root), cfg, undefined, 'api');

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
    repos: [
      { key: 'api', path: join(root, 'api'), worktrees: join(root, 'wt-api'), workflows: [], git },
      { key: 'web', path: join(root, 'web'), worktrees: join(root, 'wt-web'), workflows: [], git },
    ],
    defaultRepo: 'api',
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

function technicalScope(repos: string[]): TechnicalScope {
  return {
    raw: {},
    affectedRepos: repos.map(repo => ({ repo, reason: 'affected', confidence: 'high' })),
    components: [],
    noGoZones: [],
  };
}
