import { describe, expect, it } from 'vitest';
import type { OutboxIssue as CoreOutboxIssue } from '@agentboard/core';
import { toOutboxIssueDto } from './outboxIssues.js';

describe('outbox issue presenters', () => {
  it('converts core dead-letter jobs to canonical contract DTOs', () => {
    expect(toOutboxIssueDto({
      id: 'job-1',
      kind: 'semantic_memory',
      projectId: 'project-1',
      provider: null,
      integrationId: null,
      taskId: null,
      attempts: 5,
      lastError: 'embedding boom',
      createdAt: new Date('2026-06-30T08:00:00.000Z'),
      updatedAt: new Date('2026-06-30T08:15:00.000Z'),
    } satisfies CoreOutboxIssue)).toEqual({
      id: 'job-1',
      kind: 'semantic_memory',
      projectId: 'project-1',
      provider: null,
      integrationId: null,
      taskId: null,
      attempts: 5,
      lastError: 'embedding boom',
      createdAt: '2026-06-30T08:00:00.000Z',
      updatedAt: '2026-06-30T08:15:00.000Z',
    });
  });
});
