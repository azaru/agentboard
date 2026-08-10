import type {
  ProjectCreateInput,
  ProjectCreateResponse,
  ProjectSummary,
} from '@agentboard/contracts';
import {
  ProjectCreateResponseSchema,
  ProjectSummarySchema,
} from '@agentboard/contracts';
import type { ApiRequester } from '../http.js';
import { throwApiResponseError } from '../http.js';

export class ProjectResource {
  constructor(private readonly api: ApiRequester) {}

  async listProjects(): Promise<ProjectSummary[]> {
    const { status, body } = await this.api.request<ProjectSummary[]>(
      'GET',
      '/v1/projects',
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list projects: HTTP ${status}`,
      );
    }
    return ProjectSummarySchema.array().parse(body);
  }

  async createProject(input: ProjectCreateInput): Promise<ProjectCreateResponse> {
    const { status, body } = await this.api.request<ProjectCreateResponse>(
      'POST',
      '/v1/projects',
      input,
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to create project: HTTP ${status}`,
      );
    }
    return ProjectCreateResponseSchema.parse(body);
  }

  async getProject(projectIdOrSlug: string): Promise<ProjectSummary> {
    const { status, body } = await this.api.request<ProjectSummary>(
      'GET',
      projectPath(projectIdOrSlug),
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return ProjectSummarySchema.parse(body);
  }

}

function projectPath(projectIdOrSlug: string): string {
  return `/v1/projects/${encodeURIComponent(projectIdOrSlug)}`;
}
