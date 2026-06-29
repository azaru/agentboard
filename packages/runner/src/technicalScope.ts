export interface TechnicalScopeComponent {
  name?: string;
  paths: string[];
}

export interface TechnicalScope {
  raw: unknown;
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

function firstStringList(record: Record<string, unknown>, keys: string[]): string[] {
  for (const key of keys) {
    const values = trimmedStringList(record[key]);
    if (values.length > 0) return values;
  }
  return [];
}

function parseComponents(value: unknown): TechnicalScopeComponent[] {
  if (Array.isArray(value)) {
    return value.flatMap((item): TechnicalScopeComponent[] => {
      if (typeof item === 'string' && item.trim()) {
        return [{ name: item.trim(), paths: item.includes('/') ? [normalizePathPattern(item)] : [] }];
      }
      const component = asRecord(item);
      const paths = firstStringList(component, ['paths', 'pathPatterns', 'allowedPaths', 'includes', 'include']);
      const name = optionalTrimmedString(component['name']) ?? optionalTrimmedString(component['key']);
      if (!name && paths.length === 0) return [];
      return [{ ...(name ? { name } : {}), paths }];
    });
  }

  const record = asRecord(value);
  return Object.entries(record).flatMap(([name, rawComponent]): TechnicalScopeComponent[] => {
    if (Array.isArray(rawComponent)) {
      return [{ name, paths: trimmedStringList(rawComponent) }];
    }
    const component = asRecord(rawComponent);
    const paths = firstStringList(component, ['paths', 'pathPatterns', 'allowedPaths', 'includes', 'include']);
    return [{ name, paths }];
  }).filter(component => component.name || component.paths.length > 0);
}

function parseNoGoZones(value: unknown): string[] {
  if (Array.isArray(value)) return trimmedStringList(value);
  const record = asRecord(value);
  return firstStringList(record, ['paths', 'pathPatterns', 'blockedPaths', 'excludes', 'exclude']);
}

export function parseTechnicalScope(value: unknown): TechnicalScope | undefined {
  const root = asRecord(value);
  if (Object.keys(root).length === 0) return undefined;
  const scope = asRecord(root['scope']);
  const source = Object.keys(scope).length > 0 ? { ...root, ...scope } : root;

  const repo =
    optionalTrimmedString(source['runnerRepo']) ??
    optionalTrimmedString(source['repo']) ??
    optionalTrimmedString(source['repository']);
  const components = parseComponents(source['components']);
  const noGoZones = parseNoGoZones(
    source['noGoZones'] ??
    source['no_go_zones'] ??
    source['blockedPaths'] ??
    source['forbiddenPaths'],
  );

  if (!repo && components.length === 0 && noGoZones.length === 0) return undefined;
  return {
    raw: value,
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
): ScopeGuardResult | undefined {
  if (!guard || !technicalScope) return undefined;

  const allowedPaths = [...new Set(technicalScope.components.flatMap(component => component.paths))];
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
    components: scope.components,
    noGoZones: scope.noGoZones,
  };
}
