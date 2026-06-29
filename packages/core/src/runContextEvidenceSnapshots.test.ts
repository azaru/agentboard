import { describe, expect, it, vi } from 'vitest';
import { ConflictError } from './errors.js';
import { recordRunDeliveredContext } from './runContextEvidenceSnapshots.js';
import type { Db } from './types.js';

function snapshotRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'snapshot-1',
    project_id: 'project-1',
    run_id: 'run-1',
    task_id: 'task-1',
    source_keys: [],
    evidence: [],
    documentation: [],
    metadata: {},
    rendered_context: null,
    rendered_context_hash: null,
    rendered_context_bytes: null,
    rendered_context_tokens_estimate: null,
    rendered_context_recorded_at: null,
    delivered_context_files: [],
    created_at: new Date('2026-06-29T10:00:00.000Z'),
    ...overrides,
  };
}

describe('recordRunDeliveredContext', () => {
  it('stores the exact rendered context with server-computed audit metadata', async () => {
    const renderedContext = '# Task\n\nNecesita contexto exacto.';
    const db = {
      query: vi.fn()
        .mockResolvedValueOnce({
          rows: [{ status: 'running', worker: 'worker-1', agent_profile_snapshot: {} }],
        })
        .mockResolvedValueOnce({
          rows: [snapshotRow()],
        })
        .mockResolvedValueOnce({
          rows: [snapshotRow({
            rendered_context: renderedContext,
            rendered_context_hash: 'b720462799efdf455980b2d57a650aec526881b4f789ff69cb8c8bc1d29daabb',
            rendered_context_bytes: 33,
            rendered_context_tokens_estimate: 9,
            rendered_context_recorded_at: new Date('2026-06-29T10:01:00.000Z'),
            delivered_context_files: [{
              path: '.agentboard/context/task.md',
              content: '# Task',
              hash: 'd93d02dde96bf24a4ec637d02f90a36fd8be2b7e3030ae2d93b2529173b53a69',
              bytes: 6,
              tokensEstimate: 2,
            }],
          })],
        }),
    };

    const snapshot = await recordRunDeliveredContext(db as unknown as Db, {
      runId: 'run-1',
      worker: 'worker-1',
      renderedContext,
      files: [{ path: '.agentboard/context/task.md', content: '# Task' }],
    });

    expect(db.query).toHaveBeenNthCalledWith(1, 'SELECT status, worker, agent_profile_snapshot FROM runs WHERE id = $1', [
      'run-1',
    ]);
    expect(db.query).toHaveBeenNthCalledWith(3, expect.stringContaining('UPDATE run_context_evidence_snapshots'), [
      'run-1',
      renderedContext,
      'b720462799efdf455980b2d57a650aec526881b4f789ff69cb8c8bc1d29daabb',
      33,
      9,
      JSON.stringify([{
        path: '.agentboard/context/task.md',
        content: '# Task',
        hash: 'd93d02dde96bf24a4ec637d02f90a36fd8be2b7e3030ae2d93b2529173b53a69',
        bytes: 6,
        tokensEstimate: 2,
      }]),
    ]);
    expect(snapshot.renderedContext).toBe(renderedContext);
    expect(snapshot.renderedContextHash).toBe('b720462799efdf455980b2d57a650aec526881b4f789ff69cb8c8bc1d29daabb');
    expect(snapshot.renderedContextBytes).toBe(33);
    expect(snapshot.renderedContextTokensEstimate).toBe(9);
    expect(snapshot.deliveredContextFiles).toEqual([{
      path: '.agentboard/context/task.md',
      content: '# Task',
      hash: 'd93d02dde96bf24a4ec637d02f90a36fd8be2b7e3030ae2d93b2529173b53a69',
      bytes: 6,
      tokensEstimate: 2,
    }]);
  });

  it('is idempotent when the same delivered context was already recorded', async () => {
    const renderedContext = '# Task';
    const existing = snapshotRow({
      rendered_context: renderedContext,
      rendered_context_hash: 'd93d02dde96bf24a4ec637d02f90a36fd8be2b7e3030ae2d93b2529173b53a69',
      rendered_context_bytes: 6,
      rendered_context_tokens_estimate: 2,
      rendered_context_recorded_at: new Date('2026-06-29T10:01:00.000Z'),
      delivered_context_files: [{
        path: '.agentboard/context/task.md',
        content: '# Task',
        hash: 'd93d02dde96bf24a4ec637d02f90a36fd8be2b7e3030ae2d93b2529173b53a69',
        bytes: 6,
        tokensEstimate: 2,
      }],
    });
    const db = {
      query: vi.fn()
        .mockResolvedValueOnce({
          rows: [{ status: 'running', worker: 'worker-1', agent_profile_snapshot: {} }],
        })
        .mockResolvedValueOnce({ rows: [existing] }),
    };

    const snapshot = await recordRunDeliveredContext(db as unknown as Db, {
      runId: 'run-1',
      worker: 'worker-1',
      renderedContext,
      files: [{ path: '.agentboard/context/task.md', content: '# Task' }],
    });

    expect(db.query).toHaveBeenCalledTimes(2);
    expect(snapshot.renderedContext).toBe(renderedContext);
    expect(snapshot.deliveredContextFiles).toHaveLength(1);
  });

  it('rejects overwriting a previously recorded delivered context', async () => {
    const db = {
      query: vi.fn()
        .mockResolvedValueOnce({
          rows: [{ status: 'running', worker: 'worker-1', agent_profile_snapshot: {} }],
        })
        .mockResolvedValueOnce({
          rows: [snapshotRow({
            rendered_context: '# Different',
            rendered_context_hash: 'different',
          })],
        }),
    };

    await expect(recordRunDeliveredContext(db as unknown as Db, {
      runId: 'run-1',
      worker: 'worker-1',
      renderedContext: '# Task',
    })).rejects.toThrow(ConflictError);
  });

  it('rejects recording context for a run owned by another worker', async () => {
    const db = {
      query: vi.fn().mockResolvedValueOnce({
        rows: [{ status: 'running', worker: 'worker-2', agent_profile_snapshot: {} }],
      }),
    };

    await expect(recordRunDeliveredContext(db as unknown as Db, {
      runId: 'run-1',
      worker: 'worker-1',
      renderedContext: '# Task',
    })).rejects.toThrow(ConflictError);
  });
});
