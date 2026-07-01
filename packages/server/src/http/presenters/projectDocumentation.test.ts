import { describe, expect, it } from 'vitest';
import type {
  DocumentationDocument as CoreDocumentationDocument,
  DocumentationSyncIssue as CoreDocumentationSyncIssue,
} from '@agentboard/core';
import {
  toDocumentationDocumentDto,
  toDocumentationSearchResultDto,
  toDocumentationSyncIssueDto,
} from './projectDocumentation.js';

describe('project documentation presenters', () => {
  it('converts documentation documents and search results to canonical DTOs', () => {
    expect(toDocumentationDocumentDto({
      id: 'doc-1',
      projectId: 'project-1',
      integrationId: 'integration-1',
      externalId: '12345',
      spaceKey: 'ENG',
      title: 'System Overview',
      url: 'https://example.test/doc-1',
      labels: ['architecture'],
      versionNumber: 7,
      sourceUpdatedAt: new Date('2026-06-30T08:00:00.000Z'),
      bodyStorage: '<p>Storage</p>',
      bodyMarkdown: '# System Overview',
      metadata: { author: 'agentboard' },
      deletedAt: null,
      publishKey: null,
      createdAt: new Date('2026-06-29T08:00:00.000Z'),
      updatedAt: new Date('2026-06-30T08:05:00.000Z'),
    } satisfies CoreDocumentationDocument)).toMatchObject({
      sourceUpdatedAt: '2026-06-30T08:00:00.000Z',
      createdAt: '2026-06-29T08:00:00.000Z',
      updatedAt: '2026-06-30T08:05:00.000Z',
    });

    expect(toDocumentationSearchResultDto({
      id: 'doc-1',
      title: 'System Overview',
      url: 'https://example.test/doc-1',
      spaceKey: 'ENG',
      score: 0.75,
      content: '# System Overview',
    })).toEqual({
      id: 'doc-1',
      title: 'System Overview',
      url: 'https://example.test/doc-1',
      spaceKey: 'ENG',
      score: 0.75,
      content: '# System Overview',
    });
  });

  it('converts sync issues to canonical contract DTOs', () => {
    expect(toDocumentationSyncIssueDto({
      id: 'sync-1',
      projectId: 'project-1',
      integrationId: 'integration-1',
      externalId: 'DOC-1',
      sourceType: 'documentation',
      severity: 'warning',
      message: 'Outdated upstream revision',
      details: { provider: 'confluence' },
      lastSeenAt: new Date('2026-06-30T08:20:00.000Z'),
      resolvedAt: null,
      createdAt: new Date('2026-06-30T08:10:00.000Z'),
      updatedAt: new Date('2026-06-30T08:20:00.000Z'),
    } satisfies CoreDocumentationSyncIssue)).toMatchObject({
      id: 'sync-1',
      lastSeenAt: '2026-06-30T08:20:00.000Z',
      resolvedAt: null,
      createdAt: '2026-06-30T08:10:00.000Z',
      updatedAt: '2026-06-30T08:20:00.000Z',
    });
  });
});
