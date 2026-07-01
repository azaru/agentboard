import {
  ProjectDashboardSchema,
  type ProjectDashboard,
} from '@agentboard/contracts';
import type { ProjectDashboard as CoreProjectDashboard } from '@agentboard/core';
import { toOutboxIssueDtos } from './outboxIssues.js';
import { toDocumentationSyncIssueDtos } from './projectDocumentation.js';

export function toProjectDashboardDto(dashboard: CoreProjectDashboard): ProjectDashboard {
  return ProjectDashboardSchema.parse({
    ...dashboard,
    outboxIssues: toOutboxIssueDtos(dashboard.outboxIssues),
    syncIssues: toDocumentationSyncIssueDtos(dashboard.syncIssues),
  });
}
