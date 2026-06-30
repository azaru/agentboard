import { describe, expect, it } from 'vitest';
import {
  AGENT_PROFILE_CAPABILITIES,
  DEFAULT_AGENT_PROFILES,
  REFERENCE_BYO_AGENT_PROFILE_KEYS,
  createAgentProfile,
} from './agentProfiles.js';

describe('reference BYO agent profiles', () => {
  it('requires business clarify to fill the issue product contract', () => {
    const profile = DEFAULT_AGENT_PROFILES.find(item => item.key === 'business-clarifier');

    expect(profile?.promptTemplate).toContain('user stories');
    expect(profile?.promptTemplate).toContain('expected behavior');
    expect(profile?.promptTemplate).toContain('acceptance criteria');
    expect(profile?.promptTemplate).toContain('add concrete inferred versions');
  });

  it('keeps reference agents selectable without introducing core executors', () => {
    const profiles = new Map(DEFAULT_AGENT_PROFILES.map(profile => [profile.key, profile]));

    for (const key of REFERENCE_BYO_AGENT_PROFILE_KEYS) {
      const profile = profiles.get(key);
      expect(profile).toMatchObject({
        key,
        capability: 'implement',
        capabilities: expect.arrayContaining(['implement']),
        executorType: 'remote_worker',
        executorKey: key,
        executorConfig: { reference: true },
      });
      expect(profile?.promptTemplate).toContain('.agentboard/artifacts');
    }
  });

  it('defines the initial routing capability vocabulary', () => {
    expect(AGENT_PROFILE_CAPABILITIES).toEqual([
      'clarify',
      'implement',
      'bugfix',
      'feature',
      'refactor',
      'test',
      'documentation',
      'review',
    ]);
  });

  it('rejects unknown capabilities on create', async () => {
    const db = {
      query: async (sql: string) => {
        if (sql.includes('SELECT id FROM projects')) return { rows: [{ id: 'project-1' }] };
        throw new Error('unexpected insert');
      },
    };

    await expect(createAgentProfile(db as never, 'project-1', {
      key: 'bad-agent',
      name: 'Bad Agent',
      capability: 'implement',
      capabilities: ['unknown' as never],
    })).rejects.toThrow(/invalid agent profile capabilities/);
  });
});
