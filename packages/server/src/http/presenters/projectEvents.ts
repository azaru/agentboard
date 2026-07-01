import {
  ProjectEventSchema,
  type ProjectEvent,
} from '@agentboard/contracts';
import type { EventRow as CoreEventRow } from '@agentboard/core';

export function toProjectEventDto(event: CoreEventRow): ProjectEvent {
  return ProjectEventSchema.parse({
    id: event.id,
    occurredAt: event.occurredAt.toISOString(),
    type: event.type,
    projectId: event.projectId,
    taskId: event.taskId,
    runId: event.runId,
    actor: event.actor,
    payload: event.payload,
  });
}

export function toProjectEventDtos(events: CoreEventRow[]): ProjectEvent[] {
  return events.map(toProjectEventDto);
}
