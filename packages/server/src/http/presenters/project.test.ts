import { describe, expect, it } from 'vitest';
import type {
  Project as CoreProject,
  ProjectIntegration as CoreProjectIntegration,
} from '@agentboard/core';
import {
  toProjectCreateResponseDto,
  toProjectDto,
} from './project.js';

const project = {
  id: 'project-1',
  organizationId: 'org-1',
  name: 'API Project',
  slug: 'api-project',
  templateKey: 'software-team',
  config: {
    name: 'API Project',
    initialState: 'intake',
    doneState: 'done',
    states: { intake: { transitions: ['done'] }, done: {} },
  },
  configYaml: 'states: {}',
  createdAt: new Date('2026-06-30T08:00:00.000Z'),
  updatedAt: new Date('2026-06-30T08:15:00.000Z'),
} satisfies CoreProject;

describe('project presenters', () => {
  it('converts projects to canonical contract DTOs', () => {
    expect(toProjectDto(project)).toMatchObject({
      id: 'project-1',
      organizationId: 'org-1',
      slug: 'api-project',
      name: 'API Project',
      templateKey: 'software-team',
      createdAt: '2026-06-30T08:00:00.000Z',
      updatedAt: '2026-06-30T08:15:00.000Z',
    });
  });

  it('converts project create responses with integration DTOs', () => {
    const integration = {
      id: 'integration-1',
      projectId: 'project-1',
      provider: 'jira',
      name: 'Jira',
      config: { projectKey: 'ENG' },
      credentialsRef: null,
      hasCredentials: false,
      enabled: true,
      createdAt: new Date('2026-06-30T08:01:00.000Z'),
      updatedAt: new Date('2026-06-30T08:02:00.000Z'),
    } satisfies CoreProjectIntegration;

    expect(toProjectCreateResponseDto({
      project,
      integrations: [integration],
    }).integrations[0]?.createdAt).toBe('2026-06-30T08:01:00.000Z');
  });
});
