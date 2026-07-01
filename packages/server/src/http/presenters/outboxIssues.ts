import {
  OutboxIssueSchema,
  type OutboxIssue,
} from '@agentboard/contracts';
import type { OutboxIssue as CoreOutboxIssue } from '@agentboard/core';

export function toOutboxIssueDto(issue: CoreOutboxIssue): OutboxIssue {
  return OutboxIssueSchema.parse({
    id: issue.id,
    kind: issue.kind,
    projectId: issue.projectId,
    provider: issue.provider,
    integrationId: issue.integrationId,
    taskId: issue.taskId,
    attempts: issue.attempts,
    lastError: issue.lastError,
    createdAt: issue.createdAt.toISOString(),
    updatedAt: issue.updatedAt.toISOString(),
  });
}

export function toOutboxIssueDtos(issues: CoreOutboxIssue[]): OutboxIssue[] {
  return issues.map(toOutboxIssueDto);
}
