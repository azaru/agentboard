import { describe, expect, it, vi } from 'vitest';
import {
  createProjectIntegrationSettings,
  listProjectIntegrationSettings,
  updateProjectIntegrationSettings,
} from './index.js';

const { list, create, update } = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
}));

vi.mock('./projects.js', () => ({
  listProjectIntegrations: list,
  createProjectIntegration: create,
  updateProjectIntegration: update,
}));

describe('project integration management', () => {
  it('delegates the minimal CRUD surface to persistence', async () => {
    await listProjectIntegrationSettings({} as never, { projectId: 'project-1' });
    await createProjectIntegrationSettings({} as never, {
      projectId: 'project-1',
      provider: 'jira',
      config: { baseUrl: 'https://example.test' },
    });
    await updateProjectIntegrationSettings({} as never, {
      projectId: 'project-1',
      integrationId: 'integration-1',
      enabled: false,
    });

    expect(list).toHaveBeenCalledWith(expect.anything(), 'project-1');
    expect(create).toHaveBeenCalledWith(expect.anything(), 'project-1', expect.objectContaining({ provider: 'jira' }));
    expect(update).toHaveBeenCalledWith(expect.anything(), 'project-1', 'integration-1', expect.objectContaining({ enabled: false }));
  });
});
