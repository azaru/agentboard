import type { Project, Task } from '@agentboard/core';

export type ProjectTaskDto = Task;

export function toProjectTaskDto(
  project: Pick<Project, 'id'>,
  task: Task,
): ProjectTaskDto {
  return {
    ...task,
    projectId: project.id,
  };
}
