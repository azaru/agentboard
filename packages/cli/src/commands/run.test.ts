import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Config } from '../client.js';
import { registerRun } from './run.js';

describe('run command', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
  });

  it('creates project task runs with the canonical task-run payload', async () => {
    const run = runBody({
      workflow: 'implement',
      workflowConfig: { verifyCommand: 'pnpm test' },
      agentProfileSnapshot: { key: 'codex-cli' },
    });
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(201, run));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerRun(program, () => cliConfig({ json: true }));

    await program.parseAsync([
      'node',
      'agentboard',
      'run',
      'T-6',
      '--workflow',
      'implement',
      '--config',
      '{"verifyCommand":"pnpm test"}',
      '--agent-profile',
      'codex-cli',
    ]);

    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual(run);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://agentboard.test/v1/projects/project-1/tasks/T-6/runs',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          workflow: 'implement',
          workflowConfig: { verifyCommand: 'pnpm test' },
          agentProfile: 'codex-cli',
        }),
      }),
    );
  });

  it('rejects invalid workflow config JSON before calling the API', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerRun(program, () => cliConfig());

    await program.parseAsync([
      'node',
      'agentboard',
      'run',
      'T-6',
      '--workflow',
      'implement',
      '--config',
      '{invalid',
    ]);

    expect(process.exitCode).toBe(2);
    expect(stderr).toHaveBeenCalledWith('Error: --config must be valid JSON\n');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

function commandProgram(): Command {
  return new Command()
    .exitOverride()
    .allowExcessArguments(false);
}

function cliConfig(overrides: Partial<Config> = {}): Config {
  return {
    url: 'http://agentboard.test',
    token: 'test-token',
    worker: 'worker-1',
    project: 'project-1',
    json: false,
    ...overrides,
  };
}

function runBody(overrides: Partial<ReturnType<typeof baseRunBody>> = {}) {
  return {
    ...baseRunBody(),
    ...overrides,
  };
}

function baseRunBody() {
  return {
    id: 'run-1',
    taskId: 'task-T-6',
    task: { key: 'T-6', projectId: 'project-1' },
    workflow: 'implement',
    dedupKey: null,
    status: 'pending',
    worker: null,
    workflowConfig: {},
    agentProfileId: null,
    agentProfileSnapshot: {},
    output: null,
    error: null,
    startedAt: null,
    finishedAt: null,
    createdAt: '2026-06-29T10:00:00.000Z',
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
