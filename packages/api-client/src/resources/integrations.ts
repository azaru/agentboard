import type {
  ProjectIntegration,
  ProjectIntegrationCreateInput,
  ProjectIntegrationUpdateInput,
} from '@agentboard/contracts';
import { ProjectIntegrationSchema } from '@agentboard/contracts';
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
