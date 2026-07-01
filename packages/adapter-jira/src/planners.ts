import { readStateMap } from '@agentboard/adapter-kit';

export function jiraProjectKeyForTask(task: { externalId?: string | null }): string | null {
  const key = task.externalId?.split('-')[0]?.trim();
  return key || null;
}

export function normalizedStatusToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function jiraStatusForLogicalState(config: Record<string, unknown>, state: string): string | null {
  const stateMap = readStateMap(config, ['statusMap']);
  const matches = Object.entries(stateMap)
    .filter(([, logicalState]) => logicalState === state)
    .map(([jiraStatus]) => jiraStatus);
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) {
    const ordered = ['statusOrder', 'availableStatuses']
      .flatMap(key => Array.isArray(config[key]) ? config[key] as unknown[] : [])
      .filter((item): item is string => typeof item === 'string');
    const preferred = ordered.find(status => matches.includes(status));
    if (preferred) return preferred;
  }
  return null;
}

export function mappedOrInferredJiraState(
  statusMap: Record<string, string>,
  jiraStatus: string,
  knownStates?: Record<string, unknown>,
): string | null {
  const direct = statusMap[jiraStatus];
  if (direct) return direct;
  const normalizedJiraStatus = normalizedStatusToken(jiraStatus);
  const mappedByStatusName = Object.entries(statusMap).find(([candidate]) =>
    normalizedStatusToken(candidate) === normalizedJiraStatus
  );
  if (mappedByStatusName) return mappedByStatusName[1];
  const mappedByLogicalState = Object.values(statusMap).find((logicalState) =>
    normalizedStatusToken(logicalState) === normalizedJiraStatus
  );
  if (mappedByLogicalState) return mappedByLogicalState;
  const stateKey = Object.keys(knownStates ?? {}).find((candidate) =>
    normalizedStatusToken(candidate) === normalizedJiraStatus
  );
  return stateKey ?? null;
}

export function jiraStateOrInitial(
  statusMap: Record<string, string>,
  jiraStatus: string,
  initialState: string,
  knownStates?: Record<string, unknown>,
): string {
  return mappedOrInferredJiraState(statusMap, jiraStatus, knownStates) ?? initialState;
}
