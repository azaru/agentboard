import { useCallback } from 'react';
import type { ProjectWorkspaceData, WebApiClient } from '../api/client.js';
import { useAsyncResource } from './useAsyncResource.js';

export function useProjectData(client: WebApiClient, projectId: string): ReturnType<typeof useAsyncResource<ProjectWorkspaceData>> {
  const load = useCallback(async (): Promise<ProjectWorkspaceData> => {
    const [project, sessions] = await Promise.all([
      client.getProject(projectId),
      client.listCollaborativeEditSessions(projectId),
    ]);
    return { project, sessions };
  }, [client, projectId]);
  return useAsyncResource(load, [load]);
}

export function useProjects(client: WebApiClient): ReturnType<typeof useAsyncResource<Awaited<ReturnType<WebApiClient['listProjects']>>>> {
  const load = useCallback(() => client.listProjects(), [client]);
  return useAsyncResource(load, [load]);
}
