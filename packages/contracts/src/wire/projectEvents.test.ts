import { describe, expect, it } from 'vitest';
import {
  ProjectEventSchema,
  ProjectEventsQuerySchema,
} from './projectEvents.js';

describe('ProjectEventSchema', () => {
  it('parses canonical event payloads', () => {
    const event = ProjectEventSchema.parse({
      id: 'event-1',
      occurredAt: '2026-06-30T09:00:00.000Z',
      type: 'task.created',
      projectId: 'project-1',
      taskId: 'task-1',
      runId: null,
      actor: 'system',
      payload: { taskKey: '1' },
    });

    expect(event).toEqual({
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

  it('rejects Date objects at the public DTO boundary', () => {
    const parsed = ProjectEventSchema.safeParse({
      id: 'event-1',
      occurredAt: new Date('2026-06-30T09:00:00.000Z'),
      type: 'task.created',
      projectId: 'project-1',
      taskId: 'task-1',
      runId: null,
      actor: 'system',
      payload: {},
    });

    expect(parsed.success).toBe(false);
  });
});

describe('ProjectEventsQuerySchema', () => {
  it('parses canonical events list and stream filters', () => {
    const query = ProjectEventsQuerySchema.parse({
      since: '10',
      task: '1',
      type: 'task.created',
      project: 'api-project',
      token: 'query-token',
    });

    expect(query).toEqual({
      since: '10',
      task: '1',
      type: 'task.created',
      project: 'api-project',
      token: 'query-token',
    });
  });

  it('rejects unknown query keys', () => {
    const parsed = ProjectEventsQuerySchema.safeParse({ board: 'legacy-board' });

    expect(parsed.success).toBe(false);
  });
});
