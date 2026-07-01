import {
  DocumentationDocumentSchema,
  DocumentationSearchResultSchema,
  DocumentationSyncIssueSchema,
  type DocumentationDocument,
  type DocumentationSearchResult,
  type DocumentationSyncIssue,
} from '@agentboard/contracts';
import type {
  DocumentationDocument as CoreDocumentationDocument,
  DocumentationSearchResult as CoreDocumentationSearchResult,
  DocumentationSyncIssue as CoreDocumentationSyncIssue,
} from '@agentboard/core';

function isoDate(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export function toDocumentationDocumentDto(
  document: CoreDocumentationDocument
): DocumentationDocument {
  return DocumentationDocumentSchema.parse({
    id: document.id,
    projectId: document.projectId,
    integrationId: document.integrationId,
    externalId: document.externalId,
    spaceKey: document.spaceKey,
    title: document.title,
    url: document.url,
    labels: document.labels,
    versionNumber: document.versionNumber,
    sourceUpdatedAt: isoDate(document.sourceUpdatedAt),
    bodyStorage: document.bodyStorage,
    bodyMarkdown: document.bodyMarkdown,
    metadata: document.metadata,
    deletedAt: isoDate(document.deletedAt),
    publishKey: document.publishKey,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  });
}

export function toDocumentationSearchResultDto(
  result: CoreDocumentationSearchResult
): DocumentationSearchResult {
  return DocumentationSearchResultSchema.parse(result);
}

export function toDocumentationSearchResultDtos(
  results: CoreDocumentationSearchResult[]
): DocumentationSearchResult[] {
  return results.map(toDocumentationSearchResultDto);
}

export function toDocumentationSyncIssueDto(
  issue: CoreDocumentationSyncIssue
): DocumentationSyncIssue {
  return DocumentationSyncIssueSchema.parse({
    id: issue.id,
    projectId: issue.projectId,
    integrationId: issue.integrationId,
    externalId: issue.externalId,
    sourceType: issue.sourceType,
    severity: issue.severity,
    message: issue.message,
    details: issue.details,
    lastSeenAt: issue.lastSeenAt.toISOString(),
    resolvedAt: issue.resolvedAt?.toISOString() ?? null,
    createdAt: issue.createdAt.toISOString(),
    updatedAt: issue.updatedAt.toISOString(),
  });
}

export function toDocumentationSyncIssueDtos(
  issues: CoreDocumentationSyncIssue[]
): DocumentationSyncIssue[] {
  return issues.map(toDocumentationSyncIssueDto);
}
