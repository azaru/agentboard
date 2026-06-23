import type {
  Db,
  DocumentationDocument,
  DocumentationSearchResult,
} from '../types.js';
import {
  getDocumentationDocument,
  searchDocumentation,
} from '../documentation.js';
import { NotFoundError } from '../errors.js';

export interface ProjectDocumentationSearchInput {
  projectId: string;
  query?: string;
  limit?: number;
}

export interface ProjectDocumentationGetInput {
  projectId: string;
  documentId: string;
}

export async function searchProjectDocumentation(
  db: Db,
  input: ProjectDocumentationSearchInput,
): Promise<DocumentationSearchResult[]> {
  return searchDocumentation(db, input.projectId, {
    query: input.query,
    limit: input.limit,
  });
}

export async function getProjectDocumentationDocument(
  db: Db,
  input: ProjectDocumentationGetInput,
): Promise<DocumentationDocument> {
  const document = await getDocumentationDocument(db, input.projectId, input.documentId);
  if (!document) {
    throw new NotFoundError(`Documentation document '${input.documentId}' not found`);
  }
  return document;
}
