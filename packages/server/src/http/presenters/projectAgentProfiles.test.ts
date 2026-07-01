import { describe, expect, it } from 'vitest';
import type { AgentProfile as CoreAgentProfile } from '@agentboard/core';
import { toAgentProfileDto } from './projectAgentProfiles.js';

describe('project agent profile presenters', () => {
  it('converts agent profiles to canonical contract DTOs', () => {
    expect(toAgentProfileDto({
      id: 'profile-1',
      projectId: 'project-1',
      key: 'implementer',
      name: 'Implementer',
      capability: 'implement',
      capabilities: ['implement', 'test'],
      executorKey: 'polling-worker',
      executorConfig: { queue: 'default' },
      promptTemplate: 'Implement the task.',
      modelConfig: { model: 'gpt-5.4' },
      enabled: true,
      createdAt: new Date('2026-06-30T08:00:00.000Z'),
      updatedAt: new Date('2026-06-30T08:15:00.000Z'),
    } satisfies CoreAgentProfile)).toEqual({
      id: 'profile-1',
      projectId: 'project-1',
      key: 'implementer',
      name: 'Implementer',
      capability: 'implement',
      capabilities: ['implement', 'test'],
      executorKey: 'polling-worker',
      executorConfig: { queue: 'default' },
      promptTemplate: 'Implement the task.',
      modelConfig: { model: 'gpt-5.4' },
      enabled: true,
      createdAt: '2026-06-30T08:00:00.000Z',
      updatedAt: '2026-06-30T08:15:00.000Z',
    });
  });
});
