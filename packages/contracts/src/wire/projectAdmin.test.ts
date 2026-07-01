import { describe, expect, it } from 'vitest';
import {
  AgentProfileCreateInputSchema,
  AgentProfileUpdateInputSchema,
  ProjectAuditEventSchema,
  ProjectAuditQuerySchema,
  ProjectCreateInputSchema,
  ProjectSummarySchema,
  ProjectIntegrationCreateInputSchema,
  ProjectIntegrationUpdateInputSchema,
  ProjectTemplateSchema,
} from './projectAdmin.js';

describe('AgentProfileCreateInputSchema', () => {
  it('parses canonical camelCase BYO agent profile payloads', () => {
    const input = AgentProfileCreateInputSchema.parse({
      key: 'codex-cli',
      name: 'Codex CLI',
      capability: 'implement',
      capabilities: ['implement', 'refactor', 'test'],
      executorKey: 'codex-cli',
      executorConfig: { reference: true },
      promptTemplate: 'Use the AgentBoard context.',
      modelConfig: { contextBudgetTokens: 120000 },
      enabled: true,
    });

    expect(input.executorKey).toBe('codex-cli');
    expect(input.executorConfig).toEqual({ reference: true });
  });

  it('rejects executor type plumbing on public profile input', () => {
    const parsed = AgentProfileCreateInputSchema.safeParse({
      key: 'codex-cli',
      name: 'Codex CLI',
      capability: 'implement',
      executorType: 'remote_worker',
    });

    expect(parsed.success).toBe(false);
  });

  it('rejects legacy snake_case profile payloads', () => {
    const parsed = AgentProfileCreateInputSchema.safeParse({
      key: 'codex-cli',
      name: 'Codex CLI',
      capability: 'implement',
      executor_type: 'remote_worker',
    });

    expect(parsed.success).toBe(false);
  });
});

describe('AgentProfileUpdateInputSchema', () => {
  it('parses partial profile updates', () => {
    const input = AgentProfileUpdateInputSchema.parse({
      executorKey: 'local-codex',
      modelConfig: { contextBudgetTokens: 64000 },
      enabled: false,
    });

    expect(input).toEqual({
      executorKey: 'local-codex',
      modelConfig: { contextBudgetTokens: 64000 },
      enabled: false,
    });
  });
});

describe('ProjectCreateInputSchema', () => {
  it('parses a project create payload with integrations', () => {
    const input = ProjectCreateInputSchema.parse({
      name: 'API SaaS Project',
      slug: 'api-saas-project',
      templateKey: 'software-team',
      integrations: [
        {
          provider: 'jira',
          config: {
            projectKey: 'AB',
          },
          credentials: {
            baseUrl: 'https://example.atlassian.net',
          },
          enabled: true,
        },
      ],
    });

    expect(input.integrations?.[0]?.provider).toBe('jira');
    expect(input.integrations?.[0]?.credentials).toEqual({
      baseUrl: 'https://example.atlassian.net',
    });
  });

  it('rejects missing integration providers', () => {
    const parsed = ProjectCreateInputSchema.safeParse({
      name: 'API SaaS Project',
      integrations: [
        {
          config: {
            projectKey: 'AB',
          },
        },
      ],
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }
    expect(parsed.error.issues[0]?.path).toEqual(['integrations', 0, 'provider']);
    expect(parsed.error.issues[0]?.message).toBe('integration provider is required');
  });
});

describe('ProjectSummarySchema', () => {
  it('parses a project summary with workflow details', () => {
    const project = ProjectSummarySchema.parse({
      id: 'project-1',
      organizationId: 'org-1',
      slug: 'api-project',
      name: 'API Project',
      templateKey: 'software-team',
      config: {
        name: 'api-project',
        initialState: 'intake',
        doneState: 'done',
        states: {
          'clarify-technical': {
            onEnter: {
              runWorkflow: 'clarify',
              agentProfile: 'technical-clarifier',
              workflowConfig: {
                audience: 'technical',
              },
              actions: [
                { type: 'context.prepare', sources: ['project.docs'] },
              ],
            },
            onRunFinished: {
              actions: [
                {
                  type: 'artifact.validate',
                  required: ['tech-spec.md', 'acceptance.json'],
                  acceptance: ['acceptance.json'],
                },
              ],
            },
            exit: {
              to: 'ready-to-develop',
            },
          },
          'ready-to-develop': {
            onEnter: {
              mode: 'queue',
              workers: ['human', 'agent'],
              claimTo: 'in-progress',
            },
            transitions: ['in-progress'],
          },
        },
        policyGates: {
          requireGreenVerify: true,
          targetStates: ['done'],
        },
      },
      configYaml: 'states: {}',
      createdAt: '2026-06-30T09:00:00.000Z',
      updatedAt: '2026-06-30T09:05:00.000Z',
    });

    expect(project.config.states['ready-to-develop']?.onEnter?.claimTo).toBe('in-progress');
    expect(project.config.policyGates?.targetStates).toEqual(['done']);
  });

  it('rejects DSL-only workflow aliases on public project summaries', () => {
    const parsed = ProjectSummarySchema.safeParse({
      id: 'project-1',
      slug: 'api-project',
      name: 'API Project',
      config: {
        states: {
          backlog: {
            on_enter: {
              mode: 'queue',
            },
            on_run_finished: {
              actions: [],
            },
            onEnter: {
              mode: 'queue',
              claim_to: 'in-progress',
            },
          },
        },
      },
    });

    expect(parsed.success).toBe(false);
  });
});

describe('ProjectTemplateSchema', () => {
  it('parses a project template payload', () => {
    const template = ProjectTemplateSchema.parse({
      key: 'software-team',
      name: 'Software Team',
      description: 'Default software delivery workflow.',
      defaultConfig: {
        initialState: 'intake',
        doneState: 'done',
        states: {
          intake: {
            transitions: ['clarify-business'],
          },
        },
      },
    });

    expect(template.defaultConfig.doneState).toBe('done');
  });

  it('rejects DSL-only workflow aliases on public project templates', () => {
    const parsed = ProjectTemplateSchema.safeParse({
      key: 'software-team',
      name: 'Software Team',
      description: 'Default software delivery workflow.',
      defaultConfig: {
        states: {
          backlog: {
            on_enter: {
              mode: 'queue',
            },
            on_run_finished: {
              actions: [],
            },
            onEnter: {
              mode: 'queue',
              claim_to: 'in-progress',
            },
          },
        },
      },
    });

    expect(parsed.success).toBe(false);
  });
});

describe('ProjectIntegrationCreateInputSchema', () => {
  it('parses integration create input', () => {
    const input = ProjectIntegrationCreateInputSchema.parse({
      provider: 'github_prs',
      name: 'GitHub',
      config: {
        repository: 'acme/app',
      },
      credentialsRef: 'secret://github',
    });

    expect(input.credentialsRef).toBe('secret://github');
  });

  it('rejects implicit discovery on integration create', () => {
    const input = ProjectIntegrationCreateInputSchema.safeParse({
      provider: 'github_prs',
      config: {
        repository: 'acme/app',
      },
      discover: true,
    });

    expect(input.success).toBe(false);
  });
});

describe('ProjectIntegrationUpdateInputSchema', () => {
  it('parses integration update input with nullable credentials', () => {
    const input = ProjectIntegrationUpdateInputSchema.parse({
      config: {
        stateMap: {
          merged: 'done',
        },
      },
      credentials: null,
      enabled: false,
    });

    expect(input.credentials).toBeNull();
    expect(input.enabled).toBe(false);
  });
});

describe('ProjectAuditEventSchema', () => {
  it('parses a representative audit event payload', () => {
    const event = ProjectAuditEventSchema.parse({
      id: 'event-1',
      occurredAt: '2026-06-30T09:00:00.000Z',
      actor: 'alice',
      action: 'policy.blocked',
      target: {
        projectId: 'project-1',
        taskId: 'task-1',
        runId: null,
      },
      result: 'blocked',
      payload: {
        reasons: ['missing_green_verify'],
      },
    });

    expect(event.result).toBe('blocked');
    expect(event.target.runId).toBeNull();
  });

  it('rejects invalid audit results', () => {
    const parsed = ProjectAuditEventSchema.safeParse({
      id: 'event-1',
      occurredAt: '2026-06-30T09:00:00.000Z',
      actor: 'alice',
      action: 'task.state_changed',
      target: {
        projectId: 'project-1',
        taskId: 'task-1',
        runId: null,
      },
      result: 'unknown',
      payload: {},
    });

    expect(parsed.success).toBe(false);
  });
});

describe('query schemas', () => {
  it('rejects invalid audit query dates', () => {
    const parsed = ProjectAuditQuerySchema.safeParse({
      since: 'not-a-date',
      limit: '10',
    });

    expect(parsed.success).toBe(false);
  });
});
