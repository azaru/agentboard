import type { RepositoryIdentity } from '@agentboard/contracts';

import { spawnArgv } from './process.js';

export interface VerifiedRepositoryMapping {
  mappingKey: string;
  repository: RepositoryIdentity;
  localPath: string;
}

export async function verifyRepositoryMappings(
  mappings: VerifiedRepositoryMapping[],
  options: { timeoutMs?: number; graceMs?: number } = {},
): Promise<void> {
  const seenKeys = new Set<string>();
  const seenPaths = new Set<string>();
  for (const mapping of mappings) {
    if (seenKeys.has(mapping.mappingKey)) {
      throw new Error('repository mapping keys must be unique in a claim');
    }
    if (seenPaths.has(mapping.localPath)) {
      throw new Error('repository mapping paths must be unique in a claim');
    }
    seenKeys.add(mapping.mappingKey);
    seenPaths.add(mapping.localPath);
  }
  for (const mapping of mappings) {
    await verifyRepositoryMapping(mapping, options);
  }
}

export async function verifyRepositoryMapping(
  mapping: VerifiedRepositoryMapping,
  options: { timeoutMs?: number; graceMs?: number } = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const graceMs = options.graceMs ?? 500;
  const root = await git(mapping.localPath, ['rev-parse', '--show-toplevel'], timeoutMs, graceMs);
  if (!root.trim()) throw new Error('local repository root is unavailable');
  const remote = await git(mapping.localPath, ['remote', 'get-url', 'origin'], timeoutMs, graceMs);
  if (!remoteMatchesRepository(remote, mapping.repository)) {
    throw new Error('local repository remote does not match the claimed GitHub repository');
  }
}

export function remoteMatchesRepository(remote: string, repository: RepositoryIdentity): boolean {
  const parsed = parseGitHubRemote(remote);
  return parsed !== null &&
    parsed.owner.toLowerCase() === repository.owner.toLowerCase() &&
    parsed.name.toLowerCase() === repository.name.toLowerCase();
}

function parseGitHubRemote(remote: string): { owner: string; name: string } | null {
  const value = remote.trim().replace(/\r?\n$/, '');
  const https = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(value);
  if (https?.[1] && https[2]) return { owner: https[1], name: https[2] };
  const ssh = /^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(value);
  if (ssh?.[1] && ssh[2]) return { owner: ssh[1], name: ssh[2] };
  const sshUrl = /^ssh:\/\/git@github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(value);
  if (sshUrl?.[1] && sshUrl[2]) return { owner: sshUrl[1], name: sshUrl[2] };
  return null;
}

async function git(
  cwd: string,
  args: string[],
  timeoutMs: number,
  graceMs: number,
): Promise<string> {
  const result = await spawnArgv({
    command: 'git',
    args: ['-C', cwd, ...args],
    cwd,
    input: '',
    timeoutMs,
    graceMs,
    maxStdoutBytes: 64_000,
    maxStderrBytes: 64_000,
  });
  if (result.timedOut || result.outputLimitExceeded || result.exitCode !== 0) {
    throw new Error('local Git repository verification failed');
  }
  return result.stdout;
}
