import {
  listDocumentationSyncIssues,
} from '../documentationSyncIssues.js';
import {
  getRunContextEvidenceSnapshot,
  listRunContextEvidenceSnapshots,
} from '../runContextEvidenceSnapshots.js';
import { NotFoundError } from '../errors.js';
import type {
  Db,
  DocumentationSyncIssue,
  RunContextEvidenceSnapshot,
} from '../types.js';

export interface ProjectMemoryIssuesInput {
  projectId: string;
  includeResolved?: boolean;
  limit?: number;
}

export interface ProjectRunEvidenceInput {
  projectId: string;
  limit?: number;
}

export interface ProjectRunEvidenceGetInput {
  projectId: string;
  runId: string;
}

export async function listProjectMemorySyncIssues(
  db: Db,
  input: ProjectMemoryIssuesInput
): Promise<DocumentationSyncIssue[]> {
  return listDocumentationSyncIssues(db, input);
}

export async function listProjectRunEvidence(
  db: Db,
  input: ProjectRunEvidenceInput
): Promise<RunContextEvidenceSnapshot[]> {
  return listRunContextEvidenceSnapshots(db, input);
}

export async function getProjectRunEvidence(
  db: Db,
  input: ProjectRunEvidenceGetInput
): Promise<RunContextEvidenceSnapshot> {
  const snapshot = await getRunContextEvidenceSnapshot(db, input.runId);
  if (!snapshot || snapshot.projectId !== input.projectId) {
    throw new NotFoundError(`Run evidence snapshot '${input.runId}' not found`);
  }
  return snapshot;
}
