import {
  ProjectIntegrationCatalogResultSchema,
  ProjectIntegrationDiscoveryResultSchema,
  ProjectIntegrationSchema,
  type ProjectIntegration,
  type ProjectIntegrationCatalogResult,
  type ProjectIntegrationDiscoveryResult,
} from '@agentboard/contracts';
import type {
  ProjectIntegration as CoreProjectIntegration,
  ProjectIntegrationCatalogResult as CoreProjectIntegrationCatalogResult,
  ProjectIntegrationDiscoveryResult as CoreProjectIntegrationDiscoveryResult,
} from '@agentboard/core';

export function toProjectIntegrationDto(integration: CoreProjectIntegration): ProjectIntegration {
  return ProjectIntegrationSchema.parse({
    id: integration.id,
    projectId: integration.projectId,
    provider: integration.provider,
    name: integration.name,
    config: integration.config,
    credentialsRef: integration.credentialsRef,
    hasCredentials: integration.hasCredentials,
    enabled: integration.enabled,
    createdAt: integration.createdAt.toISOString(),
    updatedAt: integration.updatedAt.toISOString(),
  });
}

export function toProjectIntegrationDtos(integrations: CoreProjectIntegration[]): ProjectIntegration[] {
  return integrations.map(toProjectIntegrationDto);
}

export function toProjectIntegrationDiscoveryResultDto(
  result: CoreProjectIntegrationDiscoveryResult,
): ProjectIntegrationDiscoveryResult {
  return ProjectIntegrationDiscoveryResultSchema.parse(result);
}

export function toProjectIntegrationCatalogResultDto(
  result: CoreProjectIntegrationCatalogResult,
): ProjectIntegrationCatalogResult {
  return ProjectIntegrationCatalogResultSchema.parse(result);
}
