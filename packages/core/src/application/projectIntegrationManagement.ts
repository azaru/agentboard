import type {
  DiscoverCapability,
} from '../adapters.js';
import type {
  Db,
  ProjectIntegration,
} from '../types.js';
import {
  createProjectIntegration,
  listProjectIntegrations,
  updateProjectIntegration,
} from '../projects.js';

export interface ProjectIntegrationManagementInput {
  projectId: string;
}

export interface ProjectIntegrationCreateInput extends ProjectIntegrationManagementInput {
  provider: string;
  name?: string;
  config?: Record<string, unknown>;
  credentialsRef?: string;
  credentials?: Record<string, unknown>;
  enabled?: boolean;
  discover?: boolean;
  discoverCapabilityForProvider?(provider: string): DiscoverCapability | undefined;
}

export interface ProjectIntegrationUpdateInput extends ProjectIntegrationManagementInput {
  integrationId: string;
  name?: string;
  config?: Record<string, unknown>;
  credentialsRef?: string | null;
  credentials?: Record<string, unknown> | null;
  enabled?: boolean;
}

export async function listProjectIntegrationSettings(
  db: Db,
  input: ProjectIntegrationManagementInput,
): Promise<ProjectIntegration[]> {
  return listProjectIntegrations(db, input.projectId);
}

export async function createProjectIntegrationSettings(
  db: Db,
  input: ProjectIntegrationCreateInput,
): Promise<ProjectIntegration> {
  const config = input.config ?? {};
  const discover = input.discover === true
    ? input.discoverCapabilityForProvider?.(input.provider)
    : undefined;
  const discoveredConfig = discover
    ? await discover.discoverConfig({ config, credentials: input.credentials })
    : config;

  return createProjectIntegration(db, input.projectId, {
    provider: input.provider,
    name: input.name,
    config: discoveredConfig,
    credentialsRef: input.credentialsRef,
    credentials: input.credentials,
    enabled: input.enabled,
  });
}

export async function updateProjectIntegrationSettings(
  db: Db,
  input: ProjectIntegrationUpdateInput,
): Promise<ProjectIntegration> {
  return updateProjectIntegration(db, input.projectId, input.integrationId, {
    name: input.name,
    config: input.config,
    credentialsRef: input.credentialsRef,
    credentials: input.credentials,
    enabled: input.enabled,
  });
}
