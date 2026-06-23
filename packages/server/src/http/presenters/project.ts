import type { Project } from '@agentboard/core';

export type ProjectDto = Project;

export function toProjectDto(project: Project): ProjectDto {
  return project;
}
