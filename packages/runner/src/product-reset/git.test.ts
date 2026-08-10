import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  remoteMatchesRepository,
  verifyRepositoryMappings,
  type VerifiedRepositoryMapping,
} from './git.js';

const repository = {
  provider: 'github' as const,
  repositoryId: '1',
  owner: 'Acme',
  name: 'Payments',
  fullName: 'Acme/Payments',
  webUrl: 'https://github.com/Acme/Payments',
  defaultBranch: 'main',
};

const tempRoots: string[] = [];

afterEach(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('product-reset local repository verification', () => {
  it('matches only GitHub remotes for the canonical repository', () => {
    expect(remoteMatchesRepository('https://github.com/acme/payments.git\n', repository)).toBe(true);
    expect(remoteMatchesRepository('git@github.com:acme/payments.git\n', repository)).toBe(true);
    expect(remoteMatchesRepository('ssh://git@github.com/acme/payments', repository)).toBe(true);
    expect(remoteMatchesRepository('https://gitlab.example/acme/payments.git', repository)).toBe(false);
    expect(remoteMatchesRepository('https://github.com/acme/other.git', repository)).toBe(false);
  });

  it('verifies multiple local mappings without writing checkout state', async () => {
    const first = makeGitRepo('acme/payments.git');
    const second = makeGitRepo('acme/shared.git');
    const mappings: VerifiedRepositoryMapping[] = [
      { mappingKey: 'payments', repository, localPath: first },
      {
        mappingKey: 'shared',
        repository: { ...repository, name: 'shared', fullName: 'Acme/shared', webUrl: 'https://github.com/Acme/shared' },
        localPath: second,
      },
    ];

    await expect(verifyRepositoryMappings(mappings)).resolves.toBeUndefined();
    expect(execFileSync('git', ['-C', first, 'status', '--porcelain'], { encoding: 'utf8' })).toBe('');
    expect(execFileSync('git', ['-C', second, 'status', '--porcelain'], { encoding: 'utf8' })).toBe('');
  });

  it('rejects duplicate mapping keys and paths before Git access', async () => {
    const mapping: VerifiedRepositoryMapping = { mappingKey: 'payments', repository, localPath: '/tmp/repo' };
    await expect(verifyRepositoryMappings([mapping, mapping])).rejects.toThrow(/keys must be unique/);
    await expect(verifyRepositoryMappings([
      mapping,
      { ...mapping, mappingKey: 'other' },
    ])).rejects.toThrow(/paths must be unique/);
  });
});

function makeGitRepo(remote: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'agentboard-product-reset-'));
  tempRoots.push(dir);
  execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', `https://github.com/${remote}`]);
  return dir;
}
