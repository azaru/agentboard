import { describe, expect, it } from 'vitest';
import {
  DeliveredContextPayloadSchema,
  ProjectRunEvidenceListQuerySchema,
  RunEvidenceSnapshotSchema,
} from './runEvidence.js';

describe('ProjectRunEvidenceListQuerySchema', () => {
  it('coerces positive limit query strings', () => {
    const query = ProjectRunEvidenceListQuerySchema.parse({ limit: '5' });

    expect(query.limit).toBe(5);
  });
});

describe('DeliveredContextPayloadSchema', () => {
  it('parses delivered-context payload files with path/content only', () => {
    const payload = DeliveredContextPayloadSchema.parse({
      worker: 'runner-a',
      renderedContext: '# Context\n\nUse the attached files.',
      files: [
        {
          path: '.agentboard/context/task.md',
          content: 'Task body',
        },
        {
          path: '.agentboard/context/manifest.json',
          content: '{\"version\":1}',
        },
      ],
    });

    expect(payload.files).toEqual([
      {
        path: '.agentboard/context/task.md',
        content: 'Task body',
      },
      {
        path: '.agentboard/context/manifest.json',
        content: '{\"version\":1}',
      },
    ]);
  });
});

describe('RunEvidenceSnapshotSchema', () => {
  it('parses the public run evidence snapshot JSON shape', () => {
    const snapshot = RunEvidenceSnapshotSchema.parse({
      id: 'evidence-1',
      projectId: 'project-1',
      runId: 'run-1',
      taskId: 'task-1',
      sourceKeys: ['doc:123', 'decision:adr-5'],
      evidence: [
        {
          sourceKey: 'doc:123',
          provider: 'confluence',
          integrationId: 'integration-1',
          kind: 'documentation',
          id: '123',
          title: 'System Overview',
          url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/123',
          content: 'Architecture summary',
          score: 0.92,
          rawScore: 1.84,
          normalizedScore: 0.92,
          scoreReasons: ['raw_score_clamped_0_1'],
          metadata: {
            spaceKey: 'ENG',
          },
        },
      ],
      documentation: [
        {
          id: '123',
          title: 'System Overview',
          url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/123',
          spaceKey: 'ENG',
          score: 0.92,
          content: 'Architecture summary',
        },
      ],
      metadata: {
        contextSelection: {
          discarded: 1,
        },
      },
      renderedContext: '# Context\n\n- System Overview',
      renderedContextHash: 'sha256:abc123',
      renderedContextBytes: 2048,
      renderedContextTokensEstimate: 512,
      renderedContextRecordedAt: '2026-06-30T09:10:00.000Z',
      deliveredContextFiles: [
        {
          path: '.agentboard/context/task.md',
          content: '# Task',
          hash: 'sha256:def456',
          bytes: 128,
          tokensEstimate: 32,
        },
      ],
      createdAt: '2026-06-30T09:05:00.000Z',
    });

    expect(snapshot.renderedContextRecordedAt).toBe('2026-06-30T09:10:00.000Z');
    expect(snapshot.evidence[0]?.kind).toBe('documentation');
    expect(snapshot.documentation[0]?.spaceKey).toBe('ENG');
    expect(snapshot.deliveredContextFiles[0]?.tokensEstimate).toBe(32);
  });

  it('rejects Date objects for public timestamp fields', () => {
    const parsed = RunEvidenceSnapshotSchema.safeParse({
      id: 'evidence-1',
      projectId: 'project-1',
      runId: 'run-1',
      taskId: 'task-1',
      sourceKeys: [],
      evidence: [],
      documentation: [],
      metadata: {},
      renderedContext: null,
      renderedContextHash: null,
      renderedContextBytes: null,
      renderedContextTokensEstimate: null,
      renderedContextRecordedAt: new Date('2026-06-30T09:10:00.000Z'),
      deliveredContextFiles: [],
      createdAt: new Date('2026-06-30T09:05:00.000Z'),
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues.map(issue => issue.path)).toEqual([
      ['renderedContextRecordedAt'],
      ['createdAt'],
    ]);
  });
});
