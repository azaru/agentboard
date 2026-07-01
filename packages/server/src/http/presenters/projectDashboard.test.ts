import { describe, expect, it } from 'vitest';
import type { ProjectDashboard as CoreProjectDashboard } from '@agentboard/core';
import { toProjectDashboardDto } from './projectDashboard.js';

describe('project dashboard presenter', () => {
  it('validates the dashboard aggregate against the public contract', () => {
    const dashboard = toProjectDashboardDto({
      projectId: 'project-1',
      generatedAt: '2026-06-30T09:00:00.000Z',
      metrics: {
        windowDays: 30,
        generatedAt: '2026-06-30T09:00:00.000Z',
        runsTotal: 1,
        runsReachedPr: 0,
        runToPrRate: 0,
        prsTotal: 0,
        prsVerifiedGreen: null,
        verifyPassRate: null,
        reopens: 0,
        clarifyToPrMedianSeconds: null,
        waitingOnHumanAge: {
          openCount: 0,
          p50Seconds: null,
          p95Seconds: null,
        },
      },
      taskStateCounts: [{ state: 'ready', count: 1 }],
      openClarifications: [],
      recentRuns: [],
      verifyFailures: [],
      outboxIssues: [{
        id: 'job-1',
        kind: 'semantic_memory',
        projectId: 'project-1',
        provider: null,
        integrationId: null,
        taskId: null,
        attempts: 5,
        lastError: 'boom',
        createdAt: new Date('2026-06-30T08:00:00.000Z'),
        updatedAt: new Date('2026-06-30T08:15:00.000Z'),
      }],
      syncIssues: [],
    } satisfies CoreProjectDashboard);

    expect(dashboard.outboxIssues[0]?.createdAt).toBe('2026-06-30T08:00:00.000Z');
  });
});
