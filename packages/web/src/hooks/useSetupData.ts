import { useCallback } from 'react';
import type { SetupData, WebApiClient } from '../api/client.js';
import { useAsyncResource } from './useAsyncResource.js';

export function useSetupData(client: WebApiClient, projectId: string): ReturnType<typeof useAsyncResource<SetupData>> {
  const load = useCallback(async (): Promise<SetupData> => {
    const [integrations, runners, repositories] = await Promise.all([
      client.listProjectIntegrations(projectId),
      client.listRunners(projectId),
      client.listProjectRepositories(projectId),
    ]);
    return { integrations, runners, repositories };
  }, [client, projectId]);
  return useAsyncResource(load, [load]);
}
