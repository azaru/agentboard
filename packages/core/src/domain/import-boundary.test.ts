import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const domainDir = fileURLToPath(new URL('./', import.meta.url));
const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));

const forbiddenPackageSources = ['pg'];
const forbiddenSourcePrefixes = ['../application/', '../infra/', 'pg/'];
const forbiddenRelativeSources = new Set([
  '../adapters.js',
  '../commentMirrorJobs.js',
  '../comments.js',
  '../contextEvidenceCache.js',
  '../credentials.js',
  '../db.js',
  '../designDecisions.js',
  '../documentation.js',
  '../documentationSyncIssues.js',
  '../embeddingProvider.js',
  '../events.js',
  '../outboxIssues.js',
  '../prOpenJobs.js',
  '../projects.js',
  '../retryableJobs.js',
  '../runContextEvidenceSnapshots.js',
  '../runs.js',
  '../semanticMemory.js',
  '../workItemTransitionJobs.js',
  '../workflowActionRuns.js',
]);

function walk(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    if (entry.name === 'dist' || entry.name === 'generated' || entry.name === 'node_modules') {
      continue;
    }

    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(fullPath));
      continue;
    }

    if (entry.isFile() && fullPath.endsWith('.ts') && !fullPath.endsWith('.test.ts')) {
      files.push(fullPath);
    }
  }

  return files.sort();
}

function importSources(contents: string): string[] {
  const sources: string[] = [];
  const pattern = /\b(?:import|export)\b[\s\S]*?\bfrom\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

  for (const match of contents.matchAll(pattern)) {
    const source = match[1] ?? match[2];
    if (source) sources.push(source);
  }

  return sources;
}

function forbiddenReason(source: string): string | null {
  if (forbiddenPackageSources.includes(source)) {
    return `forbidden package import '${source}'`;
  }

  if (forbiddenSourcePrefixes.some(prefix => source.startsWith(prefix))) {
    return `forbidden import '${source}'`;
  }

  if (forbiddenRelativeSources.has(source)) {
    return `forbidden import '${source}'`;
  }

  return null;
}

describe('core domain import boundaries', () => {
  it('keeps domain production files free of persistence and effectful imports', () => {
    const violations: string[] = [];

    for (const filePath of walk(domainDir)) {
      const relativePath = path.relative(repoRoot, filePath);
      const contents = fs.readFileSync(filePath, 'utf8');

      for (const source of importSources(contents)) {
        const reason = forbiddenReason(source);
        if (reason) violations.push(`${relativePath}: ${reason}`);
      }
    }

    expect(violations).toEqual([]);
  });
});
