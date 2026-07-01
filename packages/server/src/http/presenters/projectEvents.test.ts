import { describe, expect, it } from 'vitest';
import type { EventRow as CoreEventRow } from '@agentboard/core';
import { toProjectEventDto } from './projectEvents.js';

describe('project event presenters', () => {
  it('converts event rows to canonical contract DTOs', () => {
    expect(toProjectEventDto({
      id: 'event-1',
      occurredAt: new Date('2026-06-30T09:00:00.000Z'),
      type: 'task.created',
      projectId: 'project-1',
      taskId: 'task-1',
      runId: null,
      actor: 'system',
      payload: { taskKey: '1' },
    } satisfies CoreEventRow)).toEqual({
      id: 'event-1',
      occurredAt: '2026-06-30T09:00:00.000Z',
      type: 'task.created',
      projectId: 'project-1',
      taskId: 'task-1',
      runId: null,
      actor: 'system',
      payload: { taskKey: '1' },
    });
  });
});
