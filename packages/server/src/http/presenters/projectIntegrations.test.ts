import { describe, expect, it } from 'vitest';
import type { ProjectIntegration as CoreProjectIntegration } from '@agentboard/core';
import { toProjectIntegrationDto } from './projectIntegrations.js';

describe('project integration presenters', () => {
  it('converts integration settings to canonical contract DTOs', () => {
    expect(toProjectIntegrationDto({
      id: 'integration-1',
      projectId: 'project-1',
      provider: 'jira',
      name: 'Jira',
      config: { projectKey: 'ENG' },
      credentialsRef: null,
      hasCredentials: true,
      enabled: true,
      createdAt: new Date('2026-06-30T08:00:00.000Z'),
      updatedAt: new Date('2026-06-30T08:15:00.000Z'),
    } satisfies CoreProjectIntegration)).toEqual({
      id: 'integration-1',
      projectId: 'project-1',
      provider: 'jira',
      name: 'Jira',
      config: { projectKey: 'ENG' },
      credentialsRef: null,
      hasCredentials: true,
      enabled: true,
      createdAt: '2026-06-30T08:00:00.000Z',
      updatedAt: '2026-06-30T08:15:00.000Z',
    });
  });

});
