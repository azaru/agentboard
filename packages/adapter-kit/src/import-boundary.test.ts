import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const packagesDir = path.join(repoRoot, 'packages');
const coreDir = path.join(packagesDir, 'core');
const serverDir = path.join(packagesDir, 'server');

function walk(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === 'dist' || entry.name === 'node_modules') continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(fullPath));
      continue;
    }
    if (
      entry.isFile() &&
      fullPath.endsWith('.ts') &&
      !fullPath.endsWith('.test.ts') &&
      !fullPath.endsWith('.integration.ts') &&
      !fullPath.endsWith('.integration.test.ts')
    ) {
      files.push(fullPath);
    }
  }
  return files;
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

function isForbiddenBoundaryImport(filePath: string, source: string): string | null {
  const relativePath = path.relative(repoRoot, filePath);
  const isAdapterKit = relativePath.startsWith(`packages${path.sep}adapter-kit${path.sep}`);
  if (source === '@agentboard/core') {
    return isAdapterKit ? `core package import '${source}'` : null;
  }
  if (source.startsWith('@agentboard/core/')) {
    return `subpath import '${source}'`;
  }
  if (source === '@agentboard/server' || source.startsWith('@agentboard/server/')) {
    return `server package import '${source}'`;
  }
  if (source.includes('packages/core/')) {
    return `direct core path import '${source}'`;
  }
  if (source.includes('packages/server/')) {
    return `direct server path import '${source}'`;
  }
  if (!source.startsWith('.')) return null;

  const resolved = path.resolve(path.dirname(filePath), source);
  const normalizedCoreDir = `${coreDir}${path.sep}`;
  if (resolved === coreDir || resolved.startsWith(normalizedCoreDir)) {
    return `relative import into core '${source}'`;
  }
  const normalizedServerDir = `${serverDir}${path.sep}`;
  if (resolved === serverDir || resolved.startsWith(normalizedServerDir)) {
    return `relative import into server '${source}'`;
  }
  return null;
}

describe('adapter package import boundaries', () => {
  it('forbids adapter production code from importing DB or core internals', () => {
    const adapterDirs = fs.readdirSync(packagesDir, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && entry.name.startsWith('adapter-'))
      .map(entry => path.join(packagesDir, entry.name, 'src'))
      .filter(srcDir => fs.existsSync(srcDir));

    const violations: string[] = [];
    for (const srcDir of adapterDirs) {
      for (const filePath of walk(srcDir)) {
        const relativePath = path.relative(repoRoot, filePath);
        const contents = fs.readFileSync(filePath, 'utf8');
        for (const source of importSources(contents)) {
          if (source === 'pg' || source.startsWith('pg/')) {
            violations.push(`${relativePath}: direct database package import '${source}'`);
            continue;
          }
          const violation = isForbiddenBoundaryImport(filePath, source);
          if (violation) violations.push(`${relativePath}: ${violation}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
