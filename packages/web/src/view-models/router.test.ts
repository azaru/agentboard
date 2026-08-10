import { describe, expect, it } from 'vitest';
import {
  parseAppRoute,
  projectRoute,
  sessionsRoute,
  setupRoute,
  workspaceRoute,
} from './router.js';

describe('product-reset router', () => {
  it('recognizes the canonical workspace URL', () => {
    expect(parseAppRoute('/ui/projects/project%2Fone/collaborative-edits/session-1')).toEqual({
      kind: 'workspace',
      projectId: 'project/one',
      sessionId: 'session-1',
    });
  });

  it('round-trips stable routes', () => {
    expect(parseAppRoute(workspaceRoute('project-1', 'session-1'))).toEqual({
      kind: 'workspace',
      projectId: 'project-1',
      sessionId: 'session-1',
    });
    expect(parseAppRoute(sessionsRoute('project-1'))).toEqual({ kind: 'sessions', projectId: 'project-1' });
    expect(parseAppRoute(setupRoute('project-1'))).toEqual({ kind: 'setup', projectId: 'project-1' });
    expect(parseAppRoute(projectRoute())).toEqual({ kind: 'projects' });
  });

  it('does not accept similarly shaped non-ui URLs', () => {
    expect(parseAppRoute('/projects/project-1/collaborative-edits/session-1').kind).toBe('not-found');
    expect(parseAppRoute('/ui/projects/project-1/other').kind).toBe('not-found');
  });
});
