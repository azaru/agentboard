import type { Pool } from 'pg';
import {
  alignExternalWorkItemState,
  deleteExternalWorkItem,
  listExternalWorkItems,
  markMissingDocumentationDeleted,
  moveExternalWorkItem,
  recordExternalWorkEvent,
  recordIntegrationEvent,
  restoreExternalWorkItem,
  updateDocumentationSyncState,
  upsertDocumentationDocument,
  upsertExternalWorkItem,
  withTransaction,
  type Db,
  type SyncRuntime,
} from '@agentboard/core';

export function createAdapterSyncRuntime(pool: Pool, db: Db = pool): SyncRuntime {
  return {
    transaction: operation =>
      withTransaction(pool, tx => operation(createAdapterSyncRuntime(pool, tx))),
    workItems: {
      upsert: input => upsertExternalWorkItem(db, input),
      move: input => moveExternalWorkItem(db, input),
      alignState: input => alignExternalWorkItemState(db, input),
      restore: input => restoreExternalWorkItem(db, input),
      delete: input => deleteExternalWorkItem(db, input),
      list: input => listExternalWorkItems(db, input),
      recordEvent: input => recordExternalWorkEvent(db, input),
    },
    documentation: {
      upsert: input => upsertDocumentationDocument(db, input),
      markMissingDeleted: (integrationId, activeExternalIds) =>
        markMissingDocumentationDeleted(db, integrationId, activeExternalIds),
      updateSyncState: (integrationId, input) =>
        updateDocumentationSyncState(db, integrationId, input),
      recordEvent: input => recordIntegrationEvent(db, input),
    },
  };
}
