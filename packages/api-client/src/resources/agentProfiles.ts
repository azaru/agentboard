import type {
  AgentProfile,
  AgentProfileCreateInput,
  AgentProfileUpdateInput,
} from '@agentboard/contracts';
import { AgentProfileSchema } from '@agentboard/contracts';
import type { ApiRequester } from '../http.js';
import { throwApiResponseError } from '../http.js';

export class ProjectAgentProfileResource {
  constructor(private readonly api: ApiRequester) {}

  async listProjectAgentProfiles(projectIdOrSlug: string): Promise<AgentProfile[]> {
    const { status, body } = await this.api.request<AgentProfile[]>(
      'GET',
      projectAgentProfilesPath(projectIdOrSlug),
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to list agent profiles for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return AgentProfileSchema.array().parse(body);
  }

  async createProjectAgentProfile(
    projectIdOrSlug: string,
    input: AgentProfileCreateInput,
  ): Promise<AgentProfile> {
    const { status, body } = await this.api.request<AgentProfile>(
      'POST',
      projectAgentProfilesPath(projectIdOrSlug),
      input,
    );
    if (status !== 201) {
      throwApiResponseError(
        status,
        body,
        `Failed to create agent profile for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return AgentProfileSchema.parse(body);
  }

  async updateProjectAgentProfile(
    projectIdOrSlug: string,
    profileId: string,
    input: AgentProfileUpdateInput,
  ): Promise<AgentProfile> {
    const { status, body } = await this.api.request<AgentProfile>(
      'PATCH',
      `${projectAgentProfilesPath(projectIdOrSlug)}/${encodeURIComponent(profileId)}`,
      input,
    );
    if (status !== 200) {
      throwApiResponseError(
        status,
        body,
        `Failed to update agent profile ${profileId} for project ${projectIdOrSlug}: HTTP ${status}`,
      );
    }
    return AgentProfileSchema.parse(body);
  }
}

function projectAgentProfilesPath(projectIdOrSlug: string): string {
  return `/v1/projects/${encodeURIComponent(projectIdOrSlug)}/agent-profiles`;
}
