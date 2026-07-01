import { describe, expect, it } from 'vitest';
import {
  DocumentationDocumentSchema,
  DocumentationSearchResultSchema,
  DocumentationSyncIssueSchema,
  ProjectDocumentationSearchQuerySchema,
  ProjectMemorySyncIssuesQuerySchema,
} from './projectDocumentation.js';

describe('ProjectDocumentationSearchQuerySchema', () => {
  it('coerces positive limit query strings', () => {
    const query = ProjectDocumentationSearchQuerySchema.parse({
      query: 'billing',
      limit: '3',
    });

    expect(query).toEqual({ query: 'billing', limit: 3 });
  });
});

describe('ProjectMemorySyncIssuesQuerySchema', () => {
  it('parses canonical includeResolved query booleans', () => {
    const query = ProjectMemorySyncIssuesQuerySchema.parse({
      includeResolved: 'true',
      limit: '20',
    });

    expect(query).toEqual({ includeResolved: true, limit: 20 });
  });
});

describe('DocumentationDocumentSchema', () => {
  it('parses the public documentation document JSON shape', () => {
    const document = DocumentationDocumentSchema.parse({
      id: 'doc-1',
      projectId: 'project-1',
      integrationId: 'integration-1',
      externalId: '12345',
      spaceKey: 'ENG',
      title: 'System Overview',
      url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/12345',
      labels: ['architecture', 'core'],
      versionNumber: 7,
      sourceUpdatedAt: '2026-06-30T10:00:00.000Z',
      bodyStorage: '<p>Storage body</p>',
      bodyMarkdown: '# System Overview',
      metadata: {
        author: 'agentboard',
      },
      deletedAt: null,
      publishKey: null,
      createdAt: '2026-06-29T08:30:00.000Z',
      updatedAt: '2026-06-30T10:05:00.000Z',
    });

    expect(document.sourceUpdatedAt).toBe('2026-06-30T10:00:00.000Z');
    expect(document.deletedAt).toBeNull();
    expect(document.publishKey).toBeNull();
    expect(document.labels).toEqual(['architecture', 'core']);
  });

  it('rejects Date objects for public timestamp fields', () => {
    const parsed = DocumentationDocumentSchema.safeParse({
      id: 'doc-1',
      projectId: 'project-1',
      integrationId: 'integration-1',
      externalId: '12345',
      spaceKey: 'ENG',
      title: 'System Overview',
      url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/12345',
      labels: ['architecture'],
      versionNumber: 7,
      sourceUpdatedAt: new Date('2026-06-30T10:00:00.000Z'),
      bodyStorage: '<p>Storage body</p>',
      bodyMarkdown: '# System Overview',
      metadata: {},
      deletedAt: new Date('2026-06-30T10:01:00.000Z'),
      publishKey: null,
      createdAt: new Date('2026-06-29T08:30:00.000Z'),
      updatedAt: new Date('2026-06-30T10:05:00.000Z'),
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues.map(issue => issue.path)).toEqual([
      ['sourceUpdatedAt'],
      ['deletedAt'],
      ['createdAt'],
      ['updatedAt'],
    ]);
  });
});

describe('DocumentationSearchResultSchema', () => {
  it('parses reduced documentation search results', () => {
    const result = DocumentationSearchResultSchema.parse({
      id: 'doc-1',
      title: 'System Overview',
      url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/12345',
      spaceKey: 'ENG',
      score: 0.75,
      content: '# System Overview',
    });

    expect(result.score).toBe(0.75);
  });
});

describe('DocumentationSyncIssueSchema', () => {
  it('parses unresolved and resolved public sync issue JSON shapes', () => {
    const unresolved = DocumentationSyncIssueSchema.parse({
      id: 'issue-1',
      projectId: 'project-1',
      integrationId: 'integration-1',
      externalId: '12345',
      sourceType: 'documentation',
      severity: 'warning',
      message: 'Label missing from source document.',
      details: {
        label: 'runbook',
      },
      lastSeenAt: '2026-06-30T10:00:00.000Z',
      resolvedAt: null,
      createdAt: '2026-06-30T09:00:00.000Z',
      updatedAt: '2026-06-30T10:00:00.000Z',
    });

    const resolved = DocumentationSyncIssueSchema.parse({
      id: 'issue-2',
      projectId: 'project-1',
      integrationId: 'integration-1',
      externalId: 'adr-5',
      sourceType: 'decision',
      severity: 'error',
      message: 'Decision publication failed.',
      details: {
        code: 'publish_failed',
      },
      lastSeenAt: '2026-06-30T11:00:00.000Z',
      resolvedAt: '2026-06-30T11:15:00.000Z',
      createdAt: '2026-06-30T09:30:00.000Z',
      updatedAt: '2026-06-30T11:15:00.000Z',
    });

    expect(unresolved.resolvedAt).toBeNull();
    expect(resolved.sourceType).toBe('decision');
    expect(resolved.severity).toBe('error');
    expect(resolved.resolvedAt).toBe('2026-06-30T11:15:00.000Z');
  });

  it('rejects Date objects for public timestamp fields', () => {
    const parsed = DocumentationSyncIssueSchema.safeParse({
      id: 'issue-1',
      projectId: 'project-1',
      integrationId: 'integration-1',
      externalId: '12345',
      sourceType: 'documentation',
      severity: 'warning',
      message: 'Label missing from source document.',
      details: {},
      lastSeenAt: new Date('2026-06-30T10:00:00.000Z'),
      resolvedAt: new Date('2026-06-30T10:30:00.000Z'),
      createdAt: new Date('2026-06-30T09:00:00.000Z'),
      updatedAt: new Date('2026-06-30T10:00:00.000Z'),
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    expect(parsed.error.issues.map(issue => issue.path)).toEqual([
      ['lastSeenAt'],
      ['resolvedAt'],
      ['createdAt'],
      ['updatedAt'],
    ]);
  });
});
