export interface TechnicalScopeComponent {
  repo: string;
  pathGlob: string;
  type: string;
}

export interface TechnicalScopeAffectedRepo {
  repo: string;
  reason: string;
  confidence: 'low' | 'medium' | 'high';
}

export interface TechnicalScope {
  raw: unknown;
  affectedRepos: TechnicalScopeAffectedRepo[];
  repo?: string;
  components: TechnicalScopeComponent[];
  noGoZones: string[];
}

export interface ScopeGuardConfig {
  mode: 'warn' | 'fail';
}

export interface ScopeGuardViolation {
  path: string;
  reason: 'outside_components' | 'no_go_zone';
  matched?: string;
}

export interface ScopeGuardResult {
  mode: 'warn' | 'fail';
  status: 'passed' | 'warned' | 'failed';
  allowedPaths: string[];
  noGoZones: string[];
  violations: ScopeGuardViolation[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function optionalTrimmedString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function trimmedStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map(item => normalizePathPattern(item)))];
}

function normalizePathPattern(value: string): string {
  return value.trim().replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '');
}

function parseAffectedRepos(value: unknown): TechnicalScopeAffectedRepo[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): TechnicalScopeAffectedRepo[] => {
    const repo = asRecord(item);
    const key = optionalTrimmedString(repo['repo']) ?? optionalTrimmedString(repo['repository']);
    const reason = optionalTrimmedString(repo['reason']) ?? '';
    const confidence = repo['confidence'];
    if (!key || !reason || (confidence !== 'low' && confidence !== 'medium' && confidence !== 'high')) return [];
    return [{ repo: key, reason, confidence }];
  });
}

function parseComponents(value: unknown): TechnicalScopeComponent[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): TechnicalScopeComponent[] => {
    const component = asRecord(item);
    const repo = optionalTrimmedString(component['repo']) ?? optionalTrimmedString(component['repository']);
    const pathGlob = optionalTrimmedString(component['pathGlob']) ?? optionalTrimmedString(component['path_glob']);
    const type = optionalTrimmedString(component['type']) ?? '';
    if (!repo || !pathGlob || !type) return [];
    return [{ repo, pathGlob: normalizePathPattern(pathGlob), type }];
  });
}

function parseNoGoZones(value: unknown): string[] {
  return Array.isArray(value) ? trimmedStringList(value) : [];
}

export function parseTechnicalScope(value: unknown): TechnicalScope | undefined {
  const root = asRecord(value);
  if (Object.keys(root).length === 0) return undefined;
  if (root['schemaVersion'] !== 1) return undefined;

  const affectedRepos = parseAffectedRepos(root['affectedRepos']);
  const components = parseComponents(root['components']);
  const noGoZones = parseNoGoZones(root['noGoZones']);
  const uniqueRepos = [...new Set(affectedRepos.map(repo => repo.repo))];
  const repo = uniqueRepos.length === 1 ? uniqueRepos[0] : undefined;

  if (affectedRepos.length === 0 && components.length === 0 && noGoZones.length === 0) return undefined;
  return {
    raw: value,
    affectedRepos,
    ...(repo ? { repo } : {}),
    components,
    noGoZones,
  };
}

export function findTechnicalScopeInDocs(
  docs: Array<{ name: string; content: string }>,
): TechnicalScope | undefined {
  for (const doc of docs) {
    if (doc.name.split('/').pop() !== 'technical-scope.json') continue;
    try {
      return parseTechnicalScope(JSON.parse(doc.content));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function resolveScopeGuardConfig(workflowConfig: unknown): ScopeGuardConfig | undefined {
  const raw = asRecord(workflowConfig)['scopeGuard'];
  if (raw === false || raw === null || raw === undefined) return undefined;
  if (raw === true) return { mode: 'warn' };
  if (raw === 'warn' || raw === 'fail') return { mode: raw };
  const guard = asRecord(raw);
  const mode = guard['mode'];
  if (mode === 'warn' || mode === 'fail') return { mode };
  return undefined;
}

function pathMatchesPattern(path: string, pattern: string): boolean {
  const prefix = pattern.endsWith('/**')
    ? pattern.slice(0, -3)
    : pattern.endsWith('/*')
      ? pattern.slice(0, -2)
      : pattern;
  if (!prefix) return false;
  return path === prefix || path.startsWith(`${prefix}/`);
}

export function evaluateScopeGuard(
  changes: Array<{ path: string }>,
  technicalScope: TechnicalScope | undefined,
  guard: ScopeGuardConfig | undefined,
  selectedRepoKey?: string,
): ScopeGuardResult | undefined {
  if (!guard || !technicalScope) return undefined;

  const allowedPaths = [...new Set(technicalScope.components
    .filter(component => !selectedRepoKey || component.repo === selectedRepoKey)
    .map(component => component.pathGlob))];
  const noGoZones = technicalScope.noGoZones;
  const violations: ScopeGuardViolation[] = [];

  for (const change of changes) {
    const path = normalizePathPattern(change.path);
    const noGoZone = noGoZones.find(pattern => pathMatchesPattern(path, pattern));
    if (noGoZone) {
      violations.push({ path, reason: 'no_go_zone', matched: noGoZone });
      continue;
    }
    if (allowedPaths.length > 0 && !allowedPaths.some(pattern => pathMatchesPattern(path, pattern))) {
      violations.push({ path, reason: 'outside_components' });
    }
  }

  return {
    mode: guard.mode,
    status: violations.length === 0 ? 'passed' : guard.mode === 'fail' ? 'failed' : 'warned',
    allowedPaths,
    noGoZones,
    violations,
  };
}

export function technicalScopeSummary(scope: TechnicalScope): Record<string, unknown> {
  return {
    ...(scope.repo ? { repo: scope.repo } : {}),
    affectedRepos: scope.affectedRepos,
    components: scope.components,
    noGoZones: scope.noGoZones,
  };
}
