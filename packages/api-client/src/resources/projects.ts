import type {
  AdapterProviderSummary,
  ProjectAuditEvent,
  ProjectCreateInput,
  ProjectCreateResponse,
  ProjectDashboard,
  ProjectSummary,
  ProjectTemplate,
} from '@agentboard/contracts';
import {
  AdapterProviderSummarySchema,
  ProjectAuditEventSchema,
  ProjectCreateResponseSchema,
  ProjectDashboardSchema,
  ProjectSummarySchema,
  ProjectTemplateSchema,
} from '@agentboard/contracts';
import type { ApiRequester } from '../http.js';
import { throwApiResponseError } from '../http.js';

export class ProjectResource {
  constructor(private readonly api: ApiRequester) {}

  async listProjectTemplates(): Promise<ProjectTemplate[]> {
    const { status, body } = await this.api.request<ProjectTemplate[]>(
      'GET',
      '/v1/project-templates',
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list project templates: HTTP ${status}`,
      );
    }
    return ProjectTemplateSchema.array().parse(body);
  }

  async listAdapterProviders(): Promise<AdapterProviderSummary[]> {
    const { status, body } = await this.api.request<AdapterProviderSummary[]>(
      'GET',
      '/v1/adapter-providers',
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list adapter providers: HTTP ${status}`,
      );
    }
    return AdapterProviderSummarySchema.array().parse(body);
  }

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

  async getProjectDashboard(
    projectIdOrSlug: string,
    input: { windowDays?: number } = {},
  ): Promise<ProjectDashboard> {
    const params = new URLSearchParams();
    if (input.windowDays !== undefined) params.set('windowDays', String(input.windowDays));
    const { status, body } = await this.api.request<ProjectDashboard>(
      'GET',
      `${projectPath(projectIdOrSlug)}/dashboard${searchParamsQuery(params)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get project dashboard for ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return ProjectDashboardSchema.parse(body);
  }

  async getProjectAudit(
    projectIdOrSlug: string,
    input: { actor?: string; type?: string; since?: string; until?: string; limit?: number } = {},
  ): Promise<ProjectAuditEvent[]> {
    const params = new URLSearchParams();
    if (input.actor) params.set('actor', input.actor);
    if (input.type) params.set('type', input.type);
    if (input.since) params.set('since', input.since);
    if (input.until) params.set('until', input.until);
    if (input.limit !== undefined) params.set('limit', String(input.limit));
    const { status, body } = await this.api.request<ProjectAuditEvent[]>(
      'GET',
      `${projectPath(projectIdOrSlug)}/audit${searchParamsQuery(params)}`,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to get project audit for ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return ProjectAuditEventSchema.array().parse(body);
  }
}

function projectPath(projectIdOrSlug: string): string {
  return `/v1/projects/${encodeURIComponent(projectIdOrSlug)}`;
}

function searchParamsQuery(params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}
