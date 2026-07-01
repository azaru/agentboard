import { describe, expect, it } from 'vitest';
import type { ProjectAuditEvent as CoreProjectAuditEvent } from '@agentboard/core';
import { toProjectAuditEventDto } from './projectAudit.js';

describe('project audit presenters', () => {
  it('converts audit events to canonical contract DTOs', () => {
    expect(toProjectAuditEventDto({
      id: 'event-1',
      occurredAt: new Date('2026-06-30T09:00:00.000Z'),
      actor: 'alice',
      action: 'policy.blocked',
      target: {
        projectId: 'project-1',
        taskId: 'task-1',
        runId: null,
      },
      result: 'blocked',
      payload: { reasons: ['missing_green_verify'] },
    } satisfies CoreProjectAuditEvent)).toEqual({
      id: 'event-1',
      occurredAt: '2026-06-30T09:00:00.000Z',
      actor: 'alice',
      action: 'policy.blocked',
      target: {
        projectId: 'project-1',
        taskId: 'task-1',
        runId: null,
      },
      result: 'blocked',
      payload: { reasons: ['missing_green_verify'] },
    });
  });
});
