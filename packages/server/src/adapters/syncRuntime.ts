import type { Pool } from 'pg';
import {
  addExternalComment,
  alignExternalWorkItemState,
  deleteExternalWorkItem,
  getExternalWorkItemVerificationGate,
  listExternalWorkItems,
  moveExternalWorkItem,
  moveExternalWorkItemByKey,
  recordExternalWorkEvent,
  recordIntegrationEvent,
  restoreExternalWorkItem,
  upsertExternalWorkItem,
  type SyncRuntime,
} from '@agentboard/core';
import {
  markMissingSyncedDesignDecisionsDeleted,
  markMissingDocumentationDeleted,
  recordDocumentationSyncIssue,
  resolveDocumentationSyncIssue,
  resolveStaleDocumentationSyncIssues,
  updateDocumentationSyncState,
  upsertDocumentationDocument,
  upsertSyncedDesignDecision,
  withTransaction,
  type Db,
} from '@agentboard/core/infra';

export function createAdapterSyncRuntime(pool: Pool, db: Db = pool): SyncRuntime {
  return {
    transaction: operation =>
      withTransaction(pool, tx => operation(createAdapterSyncRuntime(pool, tx))),
    workItems: {
      upsert: input => upsertExternalWorkItem(db, input),
      move: input => moveExternalWorkItem(db, input),
      moveByKey: input => moveExternalWorkItemByKey(db, input),
      verificationGate: input => getExternalWorkItemVerificationGate(db, input),
      alignState: input => alignExternalWorkItemState(db, input),
      restore: input => restoreExternalWorkItem(db, input),
      delete: input => deleteExternalWorkItem(db, input),
      list: input => listExternalWorkItems(db, input),
      recordEvent: input => recordExternalWorkEvent(db, input),
    },
    comments: {
      addExternal: input => addExternalComment(db, input),
    },
    documentation: {
      upsert: input => upsertDocumentationDocument(db, input),
      upsertDecision: input => upsertSyncedDesignDecision(db, input),
      markMissingDeleted: (integrationId, activeExternalIds) =>
        markMissingDocumentationDeleted(db, integrationId, activeExternalIds),
      markMissingDecisionsDeleted: (integrationId, activeExternalIds) =>
        markMissingSyncedDesignDecisionsDeleted(db, integrationId, activeExternalIds),
      updateSyncState: (integrationId, input) =>
        updateDocumentationSyncState(db, integrationId, input),
      recordIssue: input => recordDocumentationSyncIssue(db, input),
      resolveIssue: input => resolveDocumentationSyncIssue(db, input),
      resolveStaleIssues: input => resolveStaleDocumentationSyncIssues(db, input),
      recordEvent: input => recordIntegrationEvent(db, input),
    },
  };
}
