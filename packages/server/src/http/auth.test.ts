import { describe, expect, it, vi } from 'vitest';
import type { FastifyReply } from 'fastify';
import { createAuthHelpers } from './auth.js';

describe('createAuthHelpers', () => {
  it('fails closed when a route permission is not registered', () => {
    const { auth } = createAuthHelpers({} as never);

    expect(() => auth('unknown:permission' as never)).toThrow(/Unknown route permission/);
  });

  it('requires an exact project scope for non-admin identities', () => {
    const { requireProjectAccess } = createAuthHelpers({} as never);
    const replyMock = {
      code: vi.fn().mockReturnThis(),
      send: vi.fn(),
    };
    const reply = replyMock as unknown as FastifyReply;
    const scoped = {
      id: 'worker-1', name: 'worker', role: 'worker', organizationId: 'org-1',
      projectId: 'project-1', capabilities: [],
    };
    const unscoped = { ...scoped, projectId: null };

    expect(requireProjectAccess(scoped, 'project-1', reply)).toBe(true);
    expect(requireProjectAccess(scoped, 'project-2', reply)).toBe(false);
    expect(requireProjectAccess(unscoped, 'project-1', reply)).toBe(false);
    expect(replyMock.code).toHaveBeenCalledWith(403);
  });
});
