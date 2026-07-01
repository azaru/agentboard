import type { Pool } from 'pg';
import {
  addExternalComment,
  alignExternalWorkItemState,
  deleteExternalWorkItem,
  getExternalWorkItemVerificationGate,
  listExternalWorkItems,
  moveExternalWorkItem,
  moveExternalWorkItemByKey,
  recordExternalDelivery,
  recordExternalWorkEvent,
  resolveJiraProjectMappings,
  restoreExternalWorkItem,
  upsertExternalWorkItem,
  type WebhookRuntime,
} from '@agentboard/core';
import {
  getProjectIntegrationCredentials,
  listEnabledProjectIntegrationsByProvider,
  withTransaction,
  type Db,
} from '@agentboard/core/infra';

export function createAdapterWebhookRuntime(pool: Pool, db: Db = pool): WebhookRuntime {
  return {
    transaction: operation =>
      withTransaction(pool, tx => operation(createAdapterWebhookRuntime(pool, tx))),
    credentials: {
      get: integrationId => getProjectIntegrationCredentials(db, integrationId),
    },
    deliveries: {
      record: (provider, deliveryId) => recordExternalDelivery(db, provider, deliveryId),
    },
    integrations: {
      listEnabledByProvider: provider => listEnabledProjectIntegrationsByProvider(db, provider),
    },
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
    jiraProjectMappings: {
      resolveProjectMappings: projectKey =>
        resolveJiraProjectMappings(db, projectKey),
    },
  };
}
