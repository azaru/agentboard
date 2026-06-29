import type {
  CatalogCapability,
  DiscoverCapability,
  IntegrationCatalogResult,
} from '../adapters.js';
import { readStateMap } from '../adapters.js';
import type {
  Db,
  ProjectIntegration,
} from '../types.js';
import type { WorkflowConfig } from '../config.js';
import {
  createProjectIntegration,
  getProject,
  listProjectIntegrations,
  updateProjectIntegration,
} from '../projects.js';
import {
  NotFoundError,
  UnsupportedCapabilityError,
  ValidationError,
} from '../errors.js';

export interface ProjectIntegrationManagementInput {
  projectId: string;
}

export interface ProjectIntegrationCreateInput extends ProjectIntegrationManagementInput {
  provider: string;
  name?: string;
  config?: Record<string, unknown>;
  credentialsRef?: string;
  credentials?: Record<string, unknown>;
  enabled?: boolean;
  discover?: boolean;
  discoverCapabilityForProvider?(provider: string): DiscoverCapability | undefined;
}

export interface ProjectIntegrationDiscoverInput extends ProjectIntegrationManagementInput {
  provider: string;
  config?: Record<string, unknown>;
  credentials?: Record<string, unknown> | null;
  discoverCapabilityForProvider?(provider: string): DiscoverCapability | undefined;
}

export interface ProjectIntegrationDiscoveryResult {
  provider: string;
  config: Record<string, unknown>;
  warnings: string[];
}

export interface ProjectIntegrationCatalogInput extends ProjectIntegrationManagementInput {
  provider: string;
  resource: string;
  params?: Record<string, unknown>;
  credentials?: Record<string, unknown> | null;
  catalogCapabilityForProvider?(provider: string): CatalogCapability | undefined;
}

export interface ProjectIntegrationCatalogResult extends IntegrationCatalogResult {
  provider: string;
}

export interface ProjectIntegrationUpdateInput extends ProjectIntegrationManagementInput {
  integrationId: string;
  name?: string;
  config?: Record<string, unknown>;
  credentialsRef?: string | null;
  credentials?: Record<string, unknown> | null;
  enabled?: boolean;
}

export async function listProjectIntegrationSettings(
  db: Db,
  input: ProjectIntegrationManagementInput,
): Promise<ProjectIntegration[]> {
  return listProjectIntegrations(db, input.projectId);
}

export async function createProjectIntegrationSettings(
  db: Db,
  input: ProjectIntegrationCreateInput,
): Promise<ProjectIntegration> {
  const config = input.config ?? {};
  const discover = input.discover === true
    ? input.discoverCapabilityForProvider?.(input.provider)
    : undefined;
  const discoveredConfig = discover
    ? await discover.discoverConfig({ config, credentials: input.credentials })
    : config;

  return createProjectIntegration(db, input.projectId, {
    provider: input.provider,
    name: input.name,
    config: discoveredConfig,
    credentialsRef: input.credentialsRef,
    credentials: input.credentials,
    enabled: input.enabled,
  });
}

export async function discoverProjectIntegrationSettings(
  db: Db,
  input: ProjectIntegrationDiscoverInput,
): Promise<ProjectIntegrationDiscoveryResult> {
  const project = await getProject(db, input.projectId);
  if (!project) throw new NotFoundError(`Project '${input.projectId}' not found`);

  const provider = input.provider.trim();
  if (!provider) throw new ValidationError('provider is required', ['provider is required']);

  const discover = input.discoverCapabilityForProvider?.(provider);
  if (!discover) {
    throw new UnsupportedCapabilityError(
      `Integration '${provider}' does not support discovery`,
    );
  }

  const discoveredConfig = await discover.discoverConfig({
    config: input.config ?? {},
    credentials: input.credentials,
  });
  const suggested = suggestProjectIntegrationMappings(provider, discoveredConfig, project.config);

  return {
    provider,
    config: suggested.config,
    warnings: suggested.warnings,
  };
}

export async function listProjectIntegrationCatalog(
  db: Db,
  input: ProjectIntegrationCatalogInput,
): Promise<ProjectIntegrationCatalogResult> {
  const project = await getProject(db, input.projectId);
  if (!project) throw new NotFoundError(`Project '${input.projectId}' not found`);

  const provider = input.provider.trim();
  if (!provider) throw new ValidationError('provider is required', ['provider is required']);

  const resource = input.resource.trim();
  if (!resource) throw new ValidationError('resource is required', ['resource is required']);

  const catalog = input.catalogCapabilityForProvider?.(provider);
  if (!catalog) {
    throw new UnsupportedCapabilityError(
      `Integration '${provider}' does not support catalog listing`,
    );
  }

  const result = await catalog.listCatalog({
    resource,
    params: input.params,
    credentials: input.credentials,
  });

  return { provider, resource: result.resource, options: result.options };
}

export async function updateProjectIntegrationSettings(
  db: Db,
  input: ProjectIntegrationUpdateInput,
): Promise<ProjectIntegration> {
  return updateProjectIntegration(db, input.projectId, input.integrationId, {
    name: input.name,
    config: input.config,
    credentialsRef: input.credentialsRef,
    credentials: input.credentials,
    enabled: input.enabled,
  });
}

function suggestProjectIntegrationMappings(
  provider: string,
  config: Record<string, unknown>,
  workflow: WorkflowConfig,
): { config: Record<string, unknown>; warnings: string[] } {
  if (provider === 'jira') return suggestJiraMappings(config, workflow);
  if (provider === 'github_prs') return suggestGitHubPrMappings(config, workflow);
  if (provider === 'confluence') return warnConfluenceSetup(config);
  return { config, warnings: [] };
}

const JIRA_STATUS_TARGETS = new Map<string, string>([
  ['backlog', 'intake'],
  ['to do', 'intake'],
  ['open', 'intake'],
  ['new', 'intake'],
  ['clarify business', 'clarify-business'],
  ['clarify tech', 'clarify-technical'],
  ['ready for dev', 'ready-to-develop'],
  ['ready to develop', 'ready-to-develop'],
  ['selected for development', 'ready-to-develop'],
  ['in progress', 'in-progress'],
  ['review', 'review'],
  ['in review', 'review'],
  ['code review', 'review'],
  ['done', 'done'],
  ['closed', 'done'],
  ['resolved', 'done'],
]);

function suggestJiraMappings(
  config: Record<string, unknown>,
  workflow: WorkflowConfig,
): { config: Record<string, unknown>; warnings: string[] } {
  const warnings: string[] = [];
  const nextConfig = { ...config };
  const statusOrder = stringList(nextConfig['statusOrder']).length > 0
    ? stringList(nextConfig['statusOrder'])
    : stringList(nextConfig['availableStatuses']);
  const statusMap = { ...readStateMap(nextConfig, ['statusMap']) };

  for (const status of statusOrder) {
    if (!statusMap[status]) {
      const preferred = JIRA_STATUS_TARGETS.get(normalizedExternalState(status));
      const target = preferred ? resolveWorkflowState(workflow, preferred) : undefined;
      if (target) statusMap[status] = target;
    }
  }

  warnMissingMappedStates(warnings, workflow, statusMap, 'jira status');

  for (const status of statusOrder) {
    if (!statusMap[status]) {
      warnings.push(`jira status '${status}' is not mapped to a project workflow state`);
    }
  }

  nextConfig['stateMap'] = statusMap;
  nextConfig['statusMap'] = statusMap;
  return { config: nextConfig, warnings };
}

function suggestGitHubPrMappings(
  config: Record<string, unknown>,
  workflow: WorkflowConfig,
): { config: Record<string, unknown>; warnings: string[] } {
  const warnings: string[] = [];
  const nextConfig = { ...config };
  const repositories = Array.isArray(nextConfig['repositories'])
    ? nextConfig['repositories'].map(item => cloneRecord(asRecord(item)))
    : [];

  const activeTarget = workflow.states['review']
    ? 'review'
    : workflow.states['in-progress']
      ? 'in-progress'
      : undefined;
  const doneTarget = resolveWorkflowState(workflow, workflow.doneState) ?? resolveWorkflowState(workflow, 'done');

  for (const repository of repositories) {
    const repoName = optionalString(repository['repository']) ?? optionalString(repository['fullName']) ?? 'unknown';
    const stateMap = { ...readStateMap(repository) };

    for (const action of ['opened', 'reopened', 'ready_for_review']) {
      if (!stateMap[action] && activeTarget) stateMap[action] = activeTarget;
    }
    for (const action of ['merged', 'closed']) {
      if (!stateMap[action] && doneTarget) stateMap[action] = doneTarget;
    }

    warnMissingMappedStates(warnings, workflow, stateMap, `github_prs repository '${repoName}' action`);
    for (const action of ['opened', 'reopened', 'ready_for_review', 'merged', 'closed']) {
      if (!stateMap[action]) {
        warnings.push(`github_prs repository '${repoName}' action '${action}' is not mapped to a project workflow state`);
      }
    }

    repository['stateMap'] = stateMap;
  }

  if (repositories.length > 0) nextConfig['repositories'] = repositories;
  return { config: nextConfig, warnings };
}

const CONFLUENCE_PUBLISH_PARENT_KEYS = [
  'operatingModel',
  'businessDocs',
  'runbooks',
  'engineering',
  'decisions',
];

function warnConfluenceSetup(
  config: Record<string, unknown>,
): { config: Record<string, unknown>; warnings: string[] } {
  const warnings: string[] = [];
  if (stringList(config['spaces']).length === 0) {
    warnings.push('confluence config.spaces must include at least one space key before sync');
  }

  const publish = asRecord(config['publish']);
  if (Object.keys(publish).length === 0) {
    warnings.push('confluence publishing setup is incomplete until publish.spaceKey and publish.parents are configured');
    return { config, warnings };
  }

  if (!optionalString(publish['spaceKey'])) {
    warnings.push('confluence publish.spaceKey is not configured; publishing artifacts will fail until set');
  }
  const parents = asRecord(publish['parents']);
  for (const key of CONFLUENCE_PUBLISH_PARENT_KEYS) {
    if (!optionalString(parents[key])) {
      warnings.push(`confluence publish.parents.${key} is not configured; related publishing will fail until set`);
    }
  }

  return { config, warnings };
}

function warnMissingMappedStates(
  warnings: string[],
  workflow: WorkflowConfig,
  stateMap: Record<string, string>,
  label: string,
): void {
  for (const [externalState, projectState] of Object.entries(stateMap)) {
    if (!workflow.states[projectState]) {
      warnings.push(`${label} '${externalState}' maps to missing project workflow state '${projectState}'`);
    }
  }
}

function resolveWorkflowState(workflow: WorkflowConfig, preferred: string): string | undefined {
  if (workflow.states[preferred]) return preferred;
  if (preferred === 'done' && workflow.states[workflow.doneState]) return workflow.doneState;
  return undefined;
}

function normalizedExternalState(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function stringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map(item => {
        if (typeof item === 'string') return item.trim();
        const record = asRecord(item);
        return optionalString(record['key']);
      })
      .filter((item): item is string => !!item);
  }
  if (typeof value === 'string') {
    return value.split(',').map(item => item.trim()).filter(Boolean);
  }
  return [];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function cloneRecord(value: Record<string, unknown>): Record<string, unknown> {
  return { ...value };
}
