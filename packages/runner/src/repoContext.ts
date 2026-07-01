import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import { basename, join } from 'node:path';

import type { RunnerRepoConfig } from './config.js';

export interface RepoContextConfig {
  enabled: boolean;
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
  if (record['repos'] !== undefined) {
    throw new Error('repo_context.repos is not supported in Phase 0; repo context always uses the selected runner repo');
  }
  return {
    enabled: record['enabled'] !== false,
    maxFiles: positiveInt(record['maxFiles'] ?? record['max_files'], DEFAULT_MAX_FILES),
    maxBytesPerFile: positiveInt(record['maxBytesPerFile'] ?? record['max_bytes_per_file'], DEFAULT_MAX_BYTES_PER_FILE),
    maxTotalBytes: positiveInt(record['maxTotalBytes'] ?? record['max_total_bytes'], DEFAULT_MAX_TOTAL_BYTES),
  };
}

export function collectRepoContext(
  repo: RunnerRepoConfig,
  repoContext: RepoContextConfig | undefined,
): RepoContextEntry[] {
  if (!repoContext?.enabled) return [];
  return [collectSingleRepoContext(repo, repoContext)];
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
