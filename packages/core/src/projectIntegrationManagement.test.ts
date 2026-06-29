import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createProjectIntegrationSettings,
  discoverProjectIntegrationSettings,
  listProjectIntegrationCatalog,
  type Db,
} from './index.js';

function projectQuery(now: Date) {
  return vi.fn(async (sql: string) => {
    if (sql.includes('FROM projects')) {
      return {
        rows: [{
          id: 'project-id',
          organization_id: 'org-id',
          name: 'Project',
          slug: 'project',
          template_key: 'software-team',
          config: { name: 'project', states: {}, initialState: 'intake' },
          config_yaml: '',
          created_at: now,
          updated_at: now,
        }],
      };
    }
    throw new Error(`Unexpected query: ${sql}`);
  });
}

describe('project integration management use cases', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('discovers provider config before creating an integration', async () => {
    vi.stubEnv('AGENTBOARD_CREDENTIALS_KEY', '01234567890123456789012345678901');
    const now = new Date('2026-06-23T10:00:00Z');
    const discoverConfig = vi.fn(async () => ({
      projectKey: 'AB',
      discovered: true,
    }));
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM projects')) {
        return {
          rows: [{
            id: 'project-id',
            organization_id: 'org-id',
            name: 'Project',
            slug: 'project',
            template_key: null,
            config: { name: 'project', states: {}, initialState: 'todo' },
            config_yaml: 'name: project',
            created_at: now,
            updated_at: now,
          }],
        };
      }

      if (sql.includes('INSERT INTO project_integrations')) {
        return {
          rows: [{
            id: 'integration-id',
            project_id: 'project-id',
            provider: params?.[1],
            name: params?.[2],
            config: JSON.parse(String(params?.[3] ?? '{}')),
            credentials_ref: params?.[4] ?? null,
            has_credentials: true,
            enabled: params?.[8],
            created_at: now,
            updated_at: now,
          }],
        };
      }

      if (sql.includes('INSERT INTO events')) {
        return {
          rows: [{
            id: '1',
            occurred_at: now,
            type: params?.[0],
            project_id: params?.[1],
            task_id: params?.[2],
            run_id: params?.[3],
            actor: params?.[4],
            payload: JSON.parse(String(params?.[5] ?? '{}')),
          }],
        };
      }

      throw new Error(`Unexpected query: ${sql}`);
    });
    const db = { query } as unknown as Db;

    const integration = await createProjectIntegrationSettings(db, {
      projectId: 'project',
      provider: 'jira',
      config: { projectKey: 'raw' },
      credentials: { apiToken: 'secret' },
      discover: true,
      discoverCapabilityForProvider: () => ({ discoverConfig }),
    });

    expect(discoverConfig).toHaveBeenCalledWith({
      config: { projectKey: 'raw' },
      credentials: { apiToken: 'secret' },
    });
    expect(integration.config).toEqual({ projectKey: 'AB', discovered: true });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO project_integrations'),
      expect.arrayContaining([
        'project-id',
        'jira',
        'jira',
        JSON.stringify({ projectKey: 'AB', discovered: true }),
      ])
    );
  });

  it('discovers project integration settings without persisting and suggests Jira mappings', async () => {
    const now = new Date('2026-06-23T10:00:00Z');
    const discoverConfig = vi.fn(async () => ({
      projectKey: 'AB',
      availableStatuses: ['Backlog', 'Clarify Business', 'Ready to develop', 'In Progress', 'Review', 'Done', 'Blocked'],
      statusOrder: ['Backlog', 'Clarify Business', 'Ready to develop', 'In Progress', 'Review', 'Done', 'Blocked'],
      statusMap: {},
      stateMap: {},
    }));
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM projects')) {
        return {
          rows: [{
            id: 'project-id',
            organization_id: 'org-id',
            name: 'Project',
            slug: 'project',
            template_key: 'software-team',
            config: {
              name: 'project',
              initialState: 'intake',
              doneState: 'done',
              states: {
                intake: {},
                'clarify-business': {},
                'clarify-technical': {},
                'ready-to-develop': {},
                'in-progress': {},
                review: {},
                done: {},
              },
            },
            config_yaml: '',
            created_at: now,
            updated_at: now,
          }],
        };
      }

      throw new Error(`Unexpected query: ${sql}`);
    });
    const db = { query } as unknown as Db;

    const result = await discoverProjectIntegrationSettings(db, {
      projectId: 'project',
      provider: 'jira',
      config: { projectKey: 'AB' },
      credentials: { apiToken: 'secret' },
      discoverCapabilityForProvider: () => ({ discoverConfig }),
    });

    expect(discoverConfig).toHaveBeenCalledWith({
      config: { projectKey: 'AB' },
      credentials: { apiToken: 'secret' },
    });
    expect(result.config.statusMap).toEqual({
      Backlog: 'intake',
      'Clarify Business': 'clarify-business',
      'Ready to develop': 'ready-to-develop',
      'In Progress': 'in-progress',
      Review: 'review',
      Done: 'done',
    });
    expect(result.config.stateMap).toEqual(result.config.statusMap);
    expect(result.warnings).toEqual([
      "jira status 'Blocked' is not mapped to a project workflow state",
    ]);
    expect(query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO project_integrations'),
      expect.anything(),
    );
    expect(query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO events'),
      expect.anything(),
    );
  });

  it('suggests GitHub PR mappings against the project workflow', async () => {
    const now = new Date('2026-06-23T10:00:00Z');
    const discoverConfig = vi.fn(async () => ({
      repositories: [
        {
          repository: 'acme/api',
          title: 'api',
          stateMap: { opened: 'custom-review' },
        },
      ],
    }));
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM projects')) {
        return {
          rows: [{
            id: 'project-id',
            organization_id: 'org-id',
            name: 'Project',
            slug: 'project',
            template_key: 'software-team',
            config: {
              name: 'project',
              initialState: 'intake',
              doneState: 'done',
              states: {
                intake: {},
                'in-progress': {},
                review: {},
                done: {},
              },
            },
            config_yaml: '',
            created_at: now,
            updated_at: now,
          }],
        };
      }

      throw new Error(`Unexpected query: ${sql}`);
    });
    const db = { query } as unknown as Db;

    const result = await discoverProjectIntegrationSettings(db, {
      projectId: 'project',
      provider: 'github_prs',
      config: { repositories: [{ repository: 'acme/api' }] },
      discoverCapabilityForProvider: () => ({ discoverConfig }),
    });

    expect((result.config.repositories as Array<{ stateMap: Record<string, string> }>)[0]!.stateMap).toEqual({
      opened: 'custom-review',
      reopened: 'review',
      ready_for_review: 'review',
      merged: 'done',
      closed: 'done',
    });
    expect(result.warnings).toEqual([
      "github_prs repository 'acme/api' action 'opened' maps to missing project workflow state 'custom-review'",
    ]);
  });

  it('lists an integration catalog through the provider capability', async () => {
    const now = new Date('2026-06-23T10:00:00Z');
    const listCatalog = vi.fn(async () => ({
      resource: 'projects',
      options: [{ value: 'SCRUM', label: 'SCRUM — Team Astro', detail: '10000' }],
    }));
    const db = { query: projectQuery(now) } as unknown as Db;

    const result = await listProjectIntegrationCatalog(db, {
      projectId: 'project',
      provider: 'jira',
      resource: 'projects',
      credentials: { apiToken: 'secret' },
      catalogCapabilityForProvider: () => ({ listCatalog }),
    });

    expect(listCatalog).toHaveBeenCalledWith({
      resource: 'projects',
      params: undefined,
      credentials: { apiToken: 'secret' },
    });
    expect(result).toEqual({
      provider: 'jira',
      resource: 'projects',
      options: [{ value: 'SCRUM', label: 'SCRUM — Team Astro', detail: '10000' }],
    });
  });

  it('rejects catalog listing when the provider lacks the capability', async () => {
    const now = new Date('2026-06-23T10:00:00Z');
    const db = { query: projectQuery(now) } as unknown as Db;

    await expect(listProjectIntegrationCatalog(db, {
      projectId: 'project',
      provider: 'jira',
      resource: 'projects',
      catalogCapabilityForProvider: () => undefined,
    })).rejects.toMatchObject({ name: 'UnsupportedCapabilityError' });
  });
});
