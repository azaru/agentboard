import type { Db, EnabledProjectIntegration } from '../types.js';
import type { SyncCapability, SyncRuntime } from '../adapters.js';
import {
  getProjectIntegrationCredentials,
  listEnabledProjectIntegrationsByProvider,
  listProjectIntegrations,
} from '../projects.js';
import {
  NotFoundError,
  UnsupportedCapabilityError,
} from '../errors.js';

export interface ProjectIntegrationSyncInput {
  projectId: string;
  integrationId: string;
  actor: string;
  runtime: SyncRuntime;
  syncCapabilityForProvider(provider: string): SyncCapability | undefined;
}

export async function syncProjectIntegration(
  db: Db,
  input: ProjectIntegrationSyncInput,
): Promise<unknown> {
  const configured = (await listProjectIntegrations(db, input.projectId))
    .find(candidate => candidate.id === input.integrationId);
  if (!configured?.enabled) {
    throw new NotFoundError(`Enabled integration '${input.integrationId}' not found`);
  }

  const sync = input.syncCapabilityForProvider(configured.provider);
  if (!sync) {
    throw new UnsupportedCapabilityError(
      `Integration '${configured.provider}' does not support sync`,
    );
  }

  const integration = await enabledIntegration(db, input.projectId, input.integrationId, configured.provider);
  if (!integration) {
    throw new NotFoundError(`Enabled ${configured.provider} integration '${input.integrationId}' not found`);
  }

  const credentials = await getProjectIntegrationCredentials(db, integration.id);
  return sync.sync({
    runtime: input.runtime,
    integration,
    credentials,
    actor: input.actor,
  });
}

async function enabledIntegration(
  db: Db,
  projectId: string,
  integrationId: string,
  provider: string,
): Promise<EnabledProjectIntegration | undefined> {
  return (await listEnabledProjectIntegrationsByProvider(db, provider))
    .find(candidate => candidate.project.id === projectId && candidate.id === integrationId);
}
