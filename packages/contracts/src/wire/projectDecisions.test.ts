import { describe, expect, it } from 'vitest';
import {
  DesignDecisionInputSchema,
  DesignDecisionListQuerySchema,
  DesignDecisionSchema,
} from './projectDecisions.js';

describe('DesignDecisionListQuerySchema', () => {
  it('coerces positive limit query strings and validates status', () => {
    const query = DesignDecisionListQuerySchema.parse({
      query: 'context',
      area: 'runner',
      status: 'accepted',
      limit: '10',
    });

    expect(query).toEqual({
      query: 'context',
      area: 'runner',
      status: 'accepted',
      limit: 10,
    });
  });

  it('rejects unknown statuses', () => {
    const parsed = DesignDecisionListQuerySchema.safeParse({ status: 'done' });

    expect(parsed.success).toBe(false);
  });
});

describe('DesignDecisionSchema', () => {
  it('parses the public JSON shape with ISO date strings', () => {
    const decision = DesignDecisionSchema.parse({
      id: 'decision-1',
      projectId: 'project-1',
      integrationId: null,
      externalId: 'adr-001',
      key: 'adr-worker-context',
      title: 'Runner delivers exact context',
      status: 'accepted',
      decisionType: 'architecture',
      areaKeys: ['runner', 'audit'],
      context: 'Delivered context must be auditable.',
      decision: 'Persist the exact rendered context payload.',
      consequences: 'Runs now fail if delivered context cannot be registered.',
      constraints: 'Control plane stores only the runner-owned context.',
      supersedesKey: null,
      sourceLinks: ['https://example.test/adr/worker-context'],
      confluencePublishKey: null,
      sourceUrl: 'https://example.test/adr/worker-context',
      sourceVersionNumber: 3,
      sourceUpdatedAt: '2026-06-30T08:00:00.000Z',
      lastSyncedAt: '2026-06-30T08:05:00.000Z',
      contentHash: 'sha256:abc123',
      deletedAt: null,
      decidedAt: '2026-06-29T10:00:00.000Z',
      lastVerifiedAt: null,
      createdBy: 'test-admin',
      updatedBy: 'test-admin',
      createdAt: '2026-06-29T09:00:00.000Z',
      updatedAt: '2026-06-30T08:05:00.000Z',
    });

    expect(decision.decidedAt).toBe('2026-06-29T10:00:00.000Z');
    expect(decision.lastVerifiedAt).toBeNull();
  });

  it('rejects Date objects for public timestamps', () => {
    const parsed = DesignDecisionSchema.safeParse({
      id: 'decision-1',
      projectId: 'project-1',
      key: 'adr-worker-context',
      title: 'Runner delivers exact context',
      status: 'accepted',
      decisionType: 'architecture',
      areaKeys: ['runner'],
      context: 'Delivered context must be auditable.',
      decision: 'Persist the exact rendered context payload.',
      consequences: 'Runs now fail if delivered context cannot be registered.',
      constraints: 'Control plane stores only the runner-owned context.',
      sourceLinks: [],
      createdBy: 'test-admin',
      updatedBy: 'test-admin',
      decidedAt: new Date('2026-06-29T10:00:00.000Z'),
      createdAt: new Date('2026-06-29T09:00:00.000Z'),
      updatedAt: new Date('2026-06-30T08:05:00.000Z'),
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues.map(issue => issue.path)).toEqual([
      ['decidedAt'],
      ['createdAt'],
      ['updatedAt'],
    ]);
  });
});

describe('DesignDecisionInputSchema', () => {
  it('parses optional arrays and nullable superseded keys', () => {
    const decisionInput = DesignDecisionInputSchema.parse({
      key: 'adr-adapter-config-ownership',
      title: 'Adapters own provider normalization',
      decisionType: 'adapter',
      areaKeys: ['adapters'],
      sourceLinks: ['https://example.test/pr/123'],
      supersedesKey: null,
    });

    expect(decisionInput.supersedesKey).toBeNull();
  });
});
