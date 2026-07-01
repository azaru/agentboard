import {
  ProjectCreateResponseSchema,
  ProjectSummarySchema,
  type ProjectCreateResponse,
  type ProjectSummary,
} from '@agentboard/contracts';
import type {
  Project,
  ProjectIntegration,
} from '@agentboard/core';
import { toProjectIntegrationDtos } from './projectIntegrations.js';

export type ProjectDto = ProjectSummary;

export function toProjectDto(project: Project): ProjectDto {
  return ProjectSummarySchema.parse({
    id: project.id,
    organizationId: project.organizationId,
    slug: project.slug,
    name: project.name,
    templateKey: project.templateKey,
    config: project.config,
    configYaml: project.configYaml,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  });
}

export function toProjectCreateResponseDto(input: {
  project: Project;
  integrations: ProjectIntegration[];
}): ProjectCreateResponse {
  return ProjectCreateResponseSchema.parse({
    project: toProjectDto(input.project),
    integrations: toProjectIntegrationDtos(input.integrations),
  });
}
