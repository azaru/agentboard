import { describe, expect, it } from 'vitest';
import {
  ProjectCreateInputSchema,
  ProjectIntegrationCreateInputSchema,
  ProjectIntegrationUpdateInputSchema,
  ProjectSummarySchema,
} from './projectAdmin.js';

describe('canonical project admin contracts', () => {
  it('parses a minimal project create payload with integrations', () => {
    const input = ProjectCreateInputSchema.parse({
      name: 'API SaaS Project',
      slug: 'api-saas-project',
      integrations: [{
        provider: 'jira',
        config: { projectKey: 'AB' },
        credentials: { baseUrl: 'https://example.atlassian.net' },
      }],
    });
    expect(input.name).toBe('API SaaS Project');
    expect(input.integrations?.[0]?.provider).toBe('jira');
    expect('templateKey' in input).toBe(false);
  });

  it('rejects workflow/template fields and missing providers', () => {
    expect(ProjectCreateInputSchema.safeParse({ name: 'Project', templateKey: 'legacy' }).success).toBe(false);
    const parsed = ProjectCreateInputSchema.safeParse({ name: 'Project', integrations: [{}] });
    expect(parsed.success).toBe(false);
  });

  it('requires the canonical project identity and timestamps', () => {
    const project = ProjectSummarySchema.parse({
      id: 'project-1',
      organizationId: 'org-1',
      slug: 'api-project',
      name: 'API Project',
      createdAt: '2026-06-30T09:00:00.000Z',
      updatedAt: '2026-06-30T09:05:00.000Z',
    });
    expect(project).toEqual(expect.objectContaining({ id: 'project-1', slug: 'api-project' }));
    expect(ProjectSummarySchema.safeParse({ ...project, config: {} }).success).toBe(false);
  });

  it('keeps integration credentials/config as the only provider settings', () => {
    const created = ProjectIntegrationCreateInputSchema.parse({
      provider: 'github_prs',
      config: { repository: 'acme/app' },
      credentialsRef: 'secret://github',
    });
    const updated = ProjectIntegrationUpdateInputSchema.parse({ credentials: null, enabled: false });
    expect(created.credentialsRef).toBe('secret://github');
    expect(updated.credentials).toBeNull();
    expect(ProjectIntegrationCreateInputSchema.safeParse({ provider: 'github_prs', discover: true }).success).toBe(false);
  });
});
