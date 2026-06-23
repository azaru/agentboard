import { listEnabledProjectIntegrationsByProvider } from '../projects.js';
import { readStateMap } from '../adapters.js';
import type { Db } from '../types.js';

export interface JiraProjectBoardMapping {
  integrationId: string;
  projectId: string;
  projectSlug: string;
  initialState: string;
  statusMap: Record<string, string>;
}

export async function resolveJiraProjectBoardMappings(
  db: Db,
  jiraProjectKey: string
): Promise<JiraProjectBoardMapping[]> {
  const resolved: JiraProjectBoardMapping[] = [];
  const integrations = await listEnabledProjectIntegrationsByProvider(db, 'jira');
  for (const integration of integrations) {
    const config = integration.config ?? {};
    if (config['projectKey'] !== jiraProjectKey) continue;
    resolved.push({
      integrationId: integration.id,
      projectId: integration.project.id,
      projectSlug: integration.project.slug,
      initialState: integration.project.config.initialState,
      statusMap: readStateMap(config, ['statusMap']),
    });
  }
  return resolved;
}
