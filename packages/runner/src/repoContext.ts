import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import { basename, join } from 'node:path';

import type { RunnerConfig, RunnerRepoConfig } from './config.js';
import type { TechnicalScope } from './technicalScope.js';

export interface RepoContextConfig {
  enabled: boolean;
  repos?: string[];
  maxFiles: number;
  maxBytesPerFile: number;
  maxTotalBytes: number;
}

export interface RepoContextEntry {
  repoKey: string;
  tree: string[];
  files: Array<{ path: string; content: string; truncated: boolean }>;
  hash: string;
}

const DEFAULT_MAX_FILES = 40;
const DEFAULT_MAX_BYTES_PER_FILE = 8_000;
const DEFAULT_MAX_TOTAL_BYTES = 48_000;
const DEFAULT_ROOT_FILES = [
  'package.json',
  'pnpm-workspace.yaml',
  'README.md',
  'tsconfig.json',
  'vite.config.ts',
  'next.config.js',
  'Dockerfile',
  'docker-compose.yml',
];
const DEFAULT_DIRS = ['src', 'packages', 'apps', 'services', 'infra'];
const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.next', '.turbo']);

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback;
}

function repoList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const repos = value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map(item => item.trim());
  return repos.length > 0 ? [...new Set(repos)] : undefined;
}

export function resolveRepoContextConfig(workflowConfig: unknown): RepoContextConfig | undefined {
  const cfg = asRecord(workflowConfig);
  const raw = cfg['repoContext'] ?? cfg['repo_context'];
  if (raw === undefined || raw === false || raw === null) return undefined;
  if (raw === true) {
    return {
      enabled: true,
      maxFiles: DEFAULT_MAX_FILES,
      maxBytesPerFile: DEFAULT_MAX_BYTES_PER_FILE,
      maxTotalBytes: DEFAULT_MAX_TOTAL_BYTES,
    };
  }
  const record = asRecord(raw);
  return {
    enabled: record['enabled'] !== false,
    repos: repoList(record['repos']),
    maxFiles: positiveInt(record['maxFiles'] ?? record['max_files'], DEFAULT_MAX_FILES),
    maxBytesPerFile: positiveInt(record['maxBytesPerFile'] ?? record['max_bytes_per_file'], DEFAULT_MAX_BYTES_PER_FILE),
    maxTotalBytes: positiveInt(record['maxTotalBytes'] ?? record['max_total_bytes'], DEFAULT_MAX_TOTAL_BYTES),
  };
}

export function repoKeysForContext(
  config: RunnerConfig,
  repoContext: RepoContextConfig | undefined,
  technicalScope: TechnicalScope | undefined,
  selectedRepoKey: string,
): string[] {
  const configured = new Set(declaredRepos(config, selectedRepoKey).map(repo => repo.key));
  const requested = repoContext?.repos ??
    (technicalScope?.affectedRepos.length
      ? technicalScope.affectedRepos.map(repo => repo.repo)
      : [...configured]);
  return [...new Set(requested)].filter(key => configured.has(key));
}

export function collectRepoContext(
  config: RunnerConfig,
  repoContext: RepoContextConfig | undefined,
  technicalScope: TechnicalScope | undefined,
  selectedRepoKey: string,
): RepoContextEntry[] {
  if (!repoContext?.enabled) return [];
  const reposByKey = new Map(declaredRepos(config, selectedRepoKey).map(repo => [repo.key, repo]));
  const keys = repoKeysForContext(config, repoContext, technicalScope, selectedRepoKey);
  return keys.flatMap(key => {
    const repo = reposByKey.get(key);
    return repo ? [collectSingleRepoContext(repo, repoContext)] : [];
  });
}

function declaredRepos(config: RunnerConfig, selectedRepoKey: string): RunnerRepoConfig[] {
  return config.repos?.length
    ? config.repos
    : [{
      key: selectedRepoKey,
      path: config.repo,
      worktrees: config.worktrees,
      workflows: [],
      git: config.git,
    }];
}

export function renderRepoContext(entries: RepoContextEntry[]): string {
  if (entries.length === 0) return 'No repo context configured.';
  return entries.map(entry => {
    const files = entry.files.length === 0
      ? 'No indexed root files.'
      : entry.files.map(file => (
        `#### ${file.path}${file.truncated ? ' (truncated)' : ''}\n\n` +
        '```text\n' +
        file.content +
        '\n```'
      )).join('\n\n');
    return [
      `### ${entry.repoKey}`,
      '',
      `Hash: ${entry.hash}`,
      '',
      '#### Tree',
      '',
      entry.tree.length === 0 ? 'No indexed tree entries.' : entry.tree.map(path => `- ${path}`).join('\n'),
      '',
      files,
    ].join('\n');
  }).join('\n\n');
}

export function repoContextHash(entries: RepoContextEntry[]): string | undefined {
  if (entries.length === 0) return undefined;
  return createHash('sha256')
    .update(JSON.stringify(entries.map(entry => ({ repo: entry.repoKey, hash: entry.hash }))))
    .digest('hex');
}

export function repoContextMetadata(entries: RepoContextEntry[]): Record<string, unknown> | undefined {
  if (entries.length === 0) return undefined;
  return {
    hash: repoContextHash(entries),
    repos: entries.map(entry => ({
      repo: entry.repoKey,
      hash: entry.hash,
      files: entry.files.map(file => file.path),
      treeEntries: entry.tree.length,
    })),
  };
}

function collectSingleRepoContext(repo: RunnerRepoConfig, cfg: RepoContextConfig): RepoContextEntry {
  const tree = collectTree(repo.path, cfg.maxFiles);
  const files = collectFiles(repo.path, cfg);
  const hash = createHash('sha256')
    .update(JSON.stringify({ repo: repo.key, tree, files: files.map(file => ({ path: file.path, content: file.content })) }))
    .digest('hex');
  return { repoKey: repo.key, tree, files, hash };
}

function collectTree(repoPath: string, maxEntries: number): string[] {
  const entries: string[] = [];
  for (const dir of DEFAULT_DIRS) {
    const dirPath = join(repoPath, dir);
    if (!existsSync(dirPath)) continue;
    collectTreeEntries(dirPath, dir, entries, maxEntries);
    if (entries.length >= maxEntries) break;
  }
  return entries;
}

function collectTreeEntries(absDir: string, relDir: string, entries: string[], maxEntries: number): void {
  let dirents: Dirent[];
  try {
    dirents = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return;
  }
  const sortedDirents = [...dirents].sort((left, right) => left.name.localeCompare(right.name));
  for (const dirent of sortedDirents) {
    if (entries.length >= maxEntries) return;
    const name = basename(dirent.name);
    if (!name || IGNORED_DIRS.has(name)) continue;
    const relPath = `${relDir}/${name}`;
    entries.push(dirent.isDirectory() ? `${relPath}/` : relPath);
    if (dirent.isDirectory()) collectTreeEntries(join(absDir, name), relPath, entries, maxEntries);
  }
}

function collectFiles(repoPath: string, cfg: RepoContextConfig): RepoContextEntry['files'] {
  const files: RepoContextEntry['files'] = [];
  let totalBytes = 0;
  for (const file of DEFAULT_ROOT_FILES) {
    if (files.length >= cfg.maxFiles || totalBytes >= cfg.maxTotalBytes) break;
    const filePath = join(repoPath, file);
    if (!existsSync(filePath)) continue;
    try {
      const raw = readFileSync(filePath, 'utf8');
      const remaining = cfg.maxTotalBytes - totalBytes;
      const maxBytes = Math.min(cfg.maxBytesPerFile, remaining);
      const content = raw.slice(0, maxBytes);
      totalBytes += content.length;
      files.push({ path: file, content, truncated: raw.length > content.length });
    } catch {
      continue;
    }
  }
  return files;
}
