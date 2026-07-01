import {
  ProjectAuditEventSchema,
  type ProjectAuditEvent,
} from '@agentboard/contracts';
import type { ProjectAuditEvent as CoreProjectAuditEvent } from '@agentboard/core';

export function toProjectAuditEventDto(event: CoreProjectAuditEvent): ProjectAuditEvent {
  return ProjectAuditEventSchema.parse({
    id: event.id,
    occurredAt: event.occurredAt.toISOString(),
    actor: event.actor,
    action: event.action,
    target: event.target,
    result: event.result,
    payload: event.payload,
  });
}

export function toProjectAuditEventDtos(events: CoreProjectAuditEvent[]): ProjectAuditEvent[] {
  return events.map(toProjectAuditEventDto);
}
