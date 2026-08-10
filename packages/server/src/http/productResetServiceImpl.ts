import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import {
  createProductResetApplicationService,
  selectGitHubIntegration,
  type ProductResetGitHubReader,
  type ProductResetApplicationService,
  type ProductResetServiceDependencies as CoreProductResetServiceDependencies,
} from '@agentboard/core';
import {
  createPostgresProductResetPersistence,
  getProjectIntegrationCredentials,
  listEnabledProjectIntegrationsByProvider,
} from '@agentboard/core/infra';
import { readJiraIssueSnapshot } from '@agentboard/adapter-jira';
import { readConfluencePages } from '@agentboard/adapter-confluence';
import { readGitHubRepositoryIdentity } from '@agentboard/adapter-github-prs';
import type {
  AgentJobClaimContext,
  JiraIssueIdentity,
  JiraIssueLocator,
  RepositoryMappingInput,
  JiraIssueSnapshot,
} from '@agentboard/contracts';
import { ProductResetError } from '@agentboard/core';

export interface ProductResetJiraReader {
  readIssue(input: { projectId: string; locator: JiraIssueLocator }): Promise<{
    integrationId: string;
    snapshot: JiraIssueSnapshot;
  }>;
}

export interface ProductResetContextReader {
  readConfluence(input: {
    projectId: string;
    issue: JiraIssueIdentity;
    sessionId: string;
  }): Promise<AgentJobClaimContext['confluenceInputs']>;
  readRepositories(input: {
    projectId: string;
    sessionId: string;
  }): Promise<AgentJobClaimContext['repositories']>;
}

export interface ProductResetServiceDependencies {
  pool: Pool;
  workspaceBaseUrl: string;
  jira?: ProductResetJiraReader;
  context?: Partial<ProductResetContextReader>;
}

function safeError(code: ConstructorParameters<typeof ProductResetError>[0], message: string): never {
  throw new ProductResetError(code, message);
}

function normalizeSiteUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  try {
    const url = new URL(value.trim());
    return url.hostname.toLowerCase().endsWith('.atlassian.net')
      ? url.origin
      : `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

function configSiteUrl(config: Record<string, unknown>): string | null {
  return normalizeSiteUrl(config.siteUrl ?? config.baseUrl ?? config.url);
}

function workspaceUrlFactory(workspaceBaseUrl: string): (input: { projectId: string; sessionId: string }) => string {
  let workspaceRoot: string;
  try {
    const parsed = new URL(workspaceBaseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('unsupported protocol');
    const path = parsed.pathname.replace(/\/+$/, '');
    workspaceRoot = `${parsed.origin}${path.endsWith('/ui') ? path : `${path}/ui`}`;
  } catch {
    throw new Error('workspaceBaseUrl must be an absolute HTTP(S) URL');
  }
  return ({ projectId, sessionId }) =>
    `${workspaceRoot}/projects/${encodeURIComponent(projectId)}/collaborative-edits/${encodeURIComponent(sessionId)}`;
}

function createJiraReader(pool: Pool, supplied?: ProductResetJiraReader): ProductResetJiraReader {
  if (supplied) return supplied;
  return {
    async readIssue(input) {
      const integrations = await listEnabledProjectIntegrationsByProvider(pool, 'jira');
      const candidates = [];
      for (const integration of integrations) {
        if (integration.projectId !== input.projectId) continue;
        if (configSiteUrl(integration.config) === normalizeSiteUrl(input.locator.siteUrl)) {
          candidates.push(integration);
          continue;
        }
        if (configSiteUrl(integration.config) === null) {
          const credentials = await getProjectIntegrationCredentials(pool, integration.id);
          if (normalizeSiteUrl(credentials?.baseUrl) === normalizeSiteUrl(input.locator.siteUrl)) candidates.push(integration);
        }
      }
      if (candidates.length === 0) safeError('not_found', 'No enabled Jira integration matches this site');
      if (candidates.length > 1) safeError('conflict', 'Multiple enabled Jira integrations match this site');
      const integration = candidates[0]!;
      const credentials = await getProjectIntegrationCredentials(pool, integration.id);
      if (!credentials) safeError('forbidden', 'Jira integration credentials are unavailable');
      try {
        return { integrationId: integration.id, snapshot: await readJiraIssueSnapshot({ locator: input.locator, credentials }) };
      } catch {
        safeError('conflict', 'Jira issue could not be read');
      }
    },
  };
}

function createContextReader(pool: Pool, supplied?: Partial<ProductResetContextReader>): ProductResetContextReader {
  const persistence = createPostgresProductResetPersistence(pool);
  return {
    readConfluence: supplied?.readConfluence ?? (async ({ projectId }) => {
      const integrations = await listEnabledProjectIntegrationsByProvider(pool, 'confluence');
      const candidates = integrations.filter(integration => integration.projectId === projectId);
      if (candidates.length === 0) return [];
      if (candidates.length > 1) safeError('conflict', 'Multiple enabled Confluence integrations are configured for this project');
      const integration = candidates[0]!;
      const rawSelections = integration.config['readThroughPages'] ?? integration.config['pages'];
      if (!Array.isArray(rawSelections) || rawSelections.length === 0) return [];
      const selections = rawSelections.flatMap(selection => {
        if (typeof selection !== 'object' || selection === null || Array.isArray(selection)) return [];
        const value = selection as Record<string, unknown>;
        if (typeof value.pageId !== 'string' || value.pageId.trim().length === 0) return [];
        return [{ pageId: value.pageId, ...(typeof value.pageUrl === 'string' ? { pageUrl: value.pageUrl } : {}) }];
      });
      if (selections.length !== rawSelections.length) safeError('conflict', 'Confluence read-through selections are invalid');
      const credentials = await getProjectIntegrationCredentials(pool, integration.id);
      if (!credentials) safeError('forbidden', 'Confluence integration credentials are unavailable');
      try {
        return await readConfluencePages({ credentials, pages: selections });
      } catch {
        safeError('conflict', 'Confluence context could not be read');
      }
    }),
    readRepositories: supplied?.readRepositories ?? (async ({ projectId }) => {
      const repositories = await persistence.listRepositories({ projectId, enabledOnly: true });
      return repositories.map(repository => ({ repository: repository.repository, mappingKey: repository.mappingKey }));
    }),
  };
}

function createGitHubReader(pool: Pool): ProductResetGitHubReader {
  return {
    async readRepository(input) {
      const integrations = await listEnabledProjectIntegrationsByProvider(pool, 'github_prs');
      const candidates = integrations.filter(candidate => candidate.projectId === input.projectId);
      const integration = selectGitHubIntegration(candidates, input.locator);
      const credentials = await getProjectIntegrationCredentials(pool, integration.id);
      if (!credentials) safeError('forbidden', 'GitHub integration credentials are unavailable');
      try {
        return {
          integrationId: integration.id,
          repository: await readGitHubRepositoryIdentity({ locator: input.locator, credentials }),
        };
      } catch {
        safeError('conflict', 'GitHub repository could not be read');
      }
    },
  };
}

export function createProductResetHttpService(deps: ProductResetServiceDependencies): ProductResetApplicationService {
  const persistence = createPostgresProductResetPersistence(deps.pool);
  const coreDeps: CoreProductResetServiceDependencies = {
    persistence,
    jira: createJiraReader(deps.pool, deps.jira),
    context: createContextReader(deps.pool, deps.context),
    github: createGitHubReader(deps.pool),
    clock: { now: () => new Date() },
    ids: { next: () => randomUUID() },
    workspaceUrls: { create: workspaceUrlFactory(deps.workspaceBaseUrl) },
  };
  return createProductResetApplicationService(coreDeps);
}

export {
  selectGitHubIntegration,
  type GitHubIntegrationSelectionCandidate,
} from '@agentboard/core';
