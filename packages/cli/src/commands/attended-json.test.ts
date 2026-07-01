import { Command } from 'commander';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Config } from '../client.js';
import { registerChecklist } from './checklist.js';
import { registerClaim } from './claim.js';
import { registerContext } from './context.js';
import { registerDone } from './done.js';
import { registerNext } from './next.js';
import { registerRunEvidence } from './runEvidence.js';

describe('attended CLI JSON contract', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
  });

  it('prints versioned JSON for next --claim', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, projectTaskBody('T-1')))
      .mockResolvedValueOnce(jsonResponse(200, { docs: [contextDocBody('tech-spec.md', 1, 'Ship it')] }));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerNext(program, () => cliConfig());

    await program.parseAsync(['node', 'agentboard', 'next', '--column', 'ready', '--claim']);

    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual({
      schemaVersion: 1,
      command: 'next',
      claimed: true,
      empty: false,
      task: projectTaskBody('T-1'),
      context: [contextDocBody('tech-spec.md', 1, 'Ship it')],
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'http://agentboard.test/v1/projects/project-1/tasks/claim-next',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          state: 'ready',
          worker: 'worker-1',
          ttlSeconds: 3600,
          source: 'attended-cli',
        }),
      }),
    );
  });

  it('prints versioned JSON for an empty claimed queue', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 204 }));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerNext(program, () => cliConfig());

    await program.parseAsync(['node', 'agentboard', 'next', '--column', 'ready', '--claim']);

    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual({
      schemaVersion: 1,
      command: 'next',
      claimed: true,
      empty: true,
      task: null,
      context: [],
    });
  });

  it('prints versioned JSON for claim renewal', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, projectTaskBody('T-2')));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerClaim(program, () => cliConfig());

    await program.parseAsync(['node', 'agentboard', 'claim', 'T-2']);

    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual({
      schemaVersion: 1,
      command: 'claim',
      task: projectTaskBody('T-2'),
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://agentboard.test/v1/projects/project-1/tasks/T-2/claim',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          worker: 'worker-1',
          ttlSeconds: 3600,
          source: 'attended-cli',
        }),
      }),
    );
  });

  it('rejects invalid claim TTL values before calling the API', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerClaim(program, () => cliConfig({ json: false }));

    await program.parseAsync(['node', 'agentboard', 'claim', 'T-2', '--ttl', 'soon']);

    expect(process.exitCode).toBe(2);
    expect(stderr).toHaveBeenCalledWith(
      'Error [bad_request]: --ttl must be a positive integer number of minutes\n',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('prints typed JSON for invalid claim TTL values in JSON mode', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerClaim(program, () => cliConfig());

    await program.parseAsync(['node', 'agentboard', 'claim', 'T-2', '--ttl', 'soon']);

    expect(process.exitCode).toBe(2);
    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual({
      schemaVersion: 1,
      error: {
        code: 'bad_request',
        message: '--ttl must be a positive integer number of minutes',
      },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects invalid next TTL values before resolving queue state', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerNext(program, () => cliConfig({ json: false }));

    await program.parseAsync(['node', 'agentboard', 'next', '--claim', '--ttl', '1.5']);

    expect(process.exitCode).toBe(2);
    expect(stderr).toHaveBeenCalledWith(
      'Error [bad_request]: --ttl must be a positive integer number of minutes\n',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('prints versioned JSON for context docs', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, {
      docs: [contextDocBody('acceptance.json', 2, '{}')],
    }));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerContext(program, () => cliConfig());

    await program.parseAsync(['node', 'agentboard', 'context', 'T-3']);

    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual({
      schemaVersion: 1,
      command: 'context',
      taskKey: 'T-3',
      docs: [contextDocBody('acceptance.json', 2, '{}')],
    });
  });

  it('sends canonical completion payloads for done', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse(200, projectTaskBody('T-5', { state: 'done' })));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerDone(program, () => cliConfig());

    await program.parseAsync([
      'node',
      'agentboard',
      'done',
      'T-5',
      '--output',
      '{"result":"merged"}',
    ]);

    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual(projectTaskBody('T-5', {
      state: 'done',
    }));
    expect(fetchMock).toHaveBeenCalledWith(
      'http://agentboard.test/v1/projects/project-1/tasks/T-5/done',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ output: { result: 'merged' } }),
      }),
    );
  });

  it('prints versioned JSON for run evidence detail', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, runEvidenceBody()));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerRunEvidence(program, () => cliConfig());

    await program.parseAsync(['node', 'agentboard', 'run-evidence', 'run-1']);

    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual({
      schemaVersion: 1,
      command: 'run-evidence',
      runId: 'run-1',
      evidence: runEvidenceBody(),
    });
  });

  it('prints versioned JSON for one delivered context file', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, runEvidenceBody()));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerRunEvidence(program, () => cliConfig());

    await program.parseAsync([
      'node',
      'agentboard',
      'run-evidence',
      'run-1',
      '--file',
      '.agentboard/context.md',
    ]);

    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual({
      schemaVersion: 1,
      command: 'run-evidence',
      runId: 'run-1',
      filePath: '.agentboard/context.md',
      file: runEvidenceBody().deliveredContextFiles[0],
    });
  });

  it('prints JSON for checklist item check', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(200, { ok: true }));
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerChecklist(program, () => cliConfig());

    await program.parseAsync(['node', 'agentboard', 'checklist', 'T-4', 'qa reviewed']);

    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual({
      ok: true,
      key: 'T-4',
      item: 'qa reviewed',
    });
  });

  it('returns a typed JSON error and exit code when project is missing', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const program = commandProgram();
    registerClaim(program, () => ({ ...cliConfig(), project: undefined }));

    await program.parseAsync(['node', 'agentboard', 'claim', 'T-4']);

    expect(process.exitCode).toBe(2);
    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual({
      schemaVersion: 1,
      error: {
        code: 'missing_project',
        message: '--project/AGENTBOARD_PROJECT is required',
      },
    });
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
    json: true,
    ...overrides,
  };
}

function projectTaskBody(key: string, overrides: Partial<ReturnType<typeof baseProjectTaskBody>> = {}) {
  return {
    ...baseProjectTaskBody(key),
    ...overrides,
  };
}

function baseProjectTaskBody(key: string) {
  return {
    id: `task-${key}`,
    key,
    projectId: 'project-1',
    title: `Task ${key}`,
    description: '',
    state: 'ready',
    metadata: {},
    externalProvider: null,
    externalId: null,
    externalDeletedAt: null,
    claimedBy: null,
    leaseExpiresAt: null,
    createdAt: '2026-06-29T10:00:00.000Z',
    updatedAt: '2026-06-29T10:00:00.000Z',
  };
}

function contextDocBody(name: string, version: number, content: string) {
  return {
    name,
    version,
    content,
    createdBy: 'worker-1',
    createdAt: '2026-06-29T10:00:00.000Z',
  };
}

function runEvidenceBody() {
  return {
    id: 'snapshot-1',
    projectId: 'project-1',
    runId: 'run-1',
    taskId: 'task-1',
    sourceKeys: ['project.docs'],
    evidence: [],
    documentation: [],
    metadata: { contextSelection: { budgetTokens: 1024 } },
    renderedContext: '# Context\nExact payload',
    renderedContextHash: 'abc123',
    renderedContextBytes: 23,
    renderedContextTokensEstimate: 6,
    renderedContextRecordedAt: '2026-06-29T10:00:00.000Z',
    deliveredContextFiles: [
      {
        path: '.agentboard/context.md',
        content: '# Context\nExact payload',
        hash: 'def456',
        bytes: 23,
        tokensEstimate: 6,
      },
    ],
    createdAt: '2026-06-29T09:59:00.000Z',
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
