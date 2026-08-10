export type AppRoute =
  | { kind: 'projects' }
  | { kind: 'project'; projectId: string }
  | { kind: 'sessions'; projectId: string }
  | { kind: 'workspace'; projectId: string; sessionId: string }
  | { kind: 'setup'; projectId: string }
  | { kind: 'not-found'; path: string };

const UI_ROOT = '/ui';

function pathParts(pathname: string): string[] {
  const path = pathname.trim() || '/';
  const withoutRoot = path === UI_ROOT || path === `${UI_ROOT}/`
    ? ''
    : path.startsWith(`${UI_ROOT}/`) ? path.slice(UI_ROOT.length) : path;
  return withoutRoot
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
}

export function parseAppRoute(pathname: string): AppRoute {
  if (pathname !== UI_ROOT && !pathname.startsWith(`${UI_ROOT}/`)) {
    return { kind: 'not-found', path: pathname };
  }
  const parts = pathParts(pathname);
  if (parts.length === 0 || (parts.length === 1 && parts[0] === 'projects')) {
    return { kind: 'projects' };
  }
  if (parts[0] !== 'projects' || !parts[1]) return { kind: 'not-found', path: pathname };
  if (parts.length === 2) return { kind: 'project', projectId: parts[1] };
  if (parts[2] === 'setup' && parts.length === 3) {
    return { kind: 'setup', projectId: parts[1] };
  }
  if (parts[2] !== 'collaborative-edits') return { kind: 'not-found', path: pathname };
  if (parts.length === 3) return { kind: 'sessions', projectId: parts[1] };
  if (parts.length === 4 && parts[3]) {
    return { kind: 'workspace', projectId: parts[1], sessionId: parts[3] };
  }
  return { kind: 'not-found', path: pathname };
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

export function projectRoute(projectId?: string): string {
  return projectId ? `${UI_ROOT}/projects/${segment(projectId)}` : `${UI_ROOT}/projects`;
}

export function sessionsRoute(projectId: string): string {
  return `${projectRoute(projectId)}/collaborative-edits`;
}

export function workspaceRoute(projectId: string, sessionId: string): string {
  return `${sessionsRoute(projectId)}/${segment(sessionId)}`;
}

export function setupRoute(projectId: string): string {
  return `${projectRoute(projectId)}/setup`;
}

export function isSameRoute(left: string, right: string): boolean {
  return parseAppRoute(left).kind === parseAppRoute(right).kind && left === right;
}
