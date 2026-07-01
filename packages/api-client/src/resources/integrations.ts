import type {
  ProjectIntegration,
  ProjectIntegrationCatalogInput,
  ProjectIntegrationCatalogResult,
  ProjectIntegrationCreateInput,
  ProjectIntegrationDiscoverInput,
  ProjectIntegrationDiscoveryResult,
  ProjectIntegrationUpdateInput,
} from '@agentboard/contracts';
import {
  ProjectIntegrationCatalogResultSchema,
  ProjectIntegrationDiscoveryResultSchema,
  ProjectIntegrationSchema,
} from '@agentboard/contracts';
import type { ApiRequester } from '../http.js';
import { throwApiResponseError } from '../http.js';

export class ProjectIntegrationResource {
  constructor(private readonly api: ApiRequester) {}

  async listProjectIntegrations(projectIdOrSlug: string): Promise<ProjectIntegration[]> {
    const { status, body } = await this.api.request<ProjectIntegration[]>(
      'GET',
      projectIntegrationsPath(projectIdOrSlug),
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list integrations for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return ProjectIntegrationSchema.array().parse(body);
  }

  async createProjectIntegration(
    projectIdOrSlug: string,
    input: ProjectIntegrationCreateInput,
  ): Promise<ProjectIntegration> {
    const { status, body } = await this.api.request<ProjectIntegration>(
      'POST',
      projectIntegrationsPath(projectIdOrSlug),
      input,
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to create integration for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return ProjectIntegrationSchema.parse(body);
  }

  async discoverProjectIntegrationSettings(
    projectIdOrSlug: string,
    input: ProjectIntegrationDiscoverInput,
  ): Promise<ProjectIntegrationDiscoveryResult> {
    const { status, body } = await this.api.request<ProjectIntegrationDiscoveryResult>(
      'POST',
      `${projectIntegrationsPath(projectIdOrSlug)}/discover`,
      input,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to discover integration settings for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return ProjectIntegrationDiscoveryResultSchema.parse(body);
  }

  async listProjectIntegrationCatalog(
    projectIdOrSlug: string,
    input: ProjectIntegrationCatalogInput,
  ): Promise<ProjectIntegrationCatalogResult> {
    const { status, body } = await this.api.request<ProjectIntegrationCatalogResult>(
      'POST',
      `${projectIntegrationsPath(projectIdOrSlug)}/catalog`,
      input,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list integration catalog for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return ProjectIntegrationCatalogResultSchema.parse(body);
  }

  async updateProjectIntegration(
    projectIdOrSlug: string,
    integrationId: string,
    input: ProjectIntegrationUpdateInput,
  ): Promise<ProjectIntegration> {
    const { status, body } = await this.api.request<ProjectIntegration>(
      'PATCH',
      `${projectIntegrationsPath(projectIdOrSlug)}/${encodeURIComponent(integrationId)}`,
      input,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to update integration ${integrationId} for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return ProjectIntegrationSchema.parse(body);
  }

}

function projectIntegrationsPath(projectIdOrSlug: string): string {
  return `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/integrations`;
}
