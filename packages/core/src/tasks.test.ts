import { describe, expect, it, vi } from 'vitest';
import {
  ClaimConflictError,
  claimProjectTask,
  completeProjectTask,
  getTaskByExternal,
  moveProjectTask,
  validateTaskMetadata,
  type Db,
} from './index.js';
import { claimNext } from './tasks.js';

describe('task external lookup', () => {
  it('scopes provider external ids by project when requested', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const query = vi.fn(async () => ({
      rows: [{
        id: 'task-id',
        project_id: 'project-id',
        key: 'AB-1',
        title: 'Task',
        description: '',
        state: 'todo',
        external_provider: 'jira',
        external_id: 'AB-1',
        external_deleted_at: null,
        claimed_by: null,
        lease_expires_at: null,
        created_at: now,
        updated_at: now,
      }],
    }));
    const db = { query } as unknown as Db;

    const task = await getTaskByExternal(db, 'jira', 'AB-1', { projectId: 'project-id' });

    expect(task?.id).toBe('task-id');
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('tasks.project_id = $3'),
      ['jira', 'AB-1', 'project-id']
    );
  });
});

describe('task metadata validation', () => {
  it('normalizes supported routing metadata keys', () => {
    expect(validateTaskMetadata({
      repo: ' web ',
      taskType: ' feature ',
      components: [' api ', 'web', 'api'],
      automation: {
        autoImplement: true,
        source: {
          provider: ' jira ',
          kind: ' label ',
          value: ' agentboard:auto-implement ',
        },
      },
    })).toEqual({
      repo: 'web',
      taskType: 'feature',
      components: ['api', 'web'],
      automation: {
        autoImplement: true,
        source: {
          provider: 'jira',
          kind: 'label',
          value: 'agentboard:auto-implement',
        },
      },
    });
  });

  it('rejects invalid, arbitrary, or oversized metadata', () => {
    expect(() => validateTaskMetadata(['repo'])).toThrow('metadata must be an object');
    expect(() => validateTaskMetadata({ token: 'secret' })).toThrow('Invalid task metadata');
    expect(() => validateTaskMetadata({ repo: '' })).toThrow('Invalid task metadata');
    expect(() => validateTaskMetadata({ components: ['api', 42] })).toThrow('Invalid task metadata');
    expect(() => validateTaskMetadata({ automation: { autoImplement: false } })).toThrow('Invalid task metadata');
    expect(() => validateTaskMetadata({
      automation: {
        autoImplement: true,
        source: { provider: 'jira', kind: 'label', value: '' },
      },
    })).toThrow('Invalid task metadata');
    expect(() => validateTaskMetadata({ components: Array.from({ length: 51 }, (_, i) => `c${i}`) }))
      .toThrow('Invalid task metadata');
  });
});

describe('task queue claim filters', () => {
  it('applies the auto-implement metadata filter inside the claim select', async () => {
    const config = {
      name: 'claim-filter-test',
      initialState: 'ready-to-develop',
      doneState: 'done',
      states: {
        'ready-to-develop': { onEnter: { mode: 'queue' } },
        done: {},
      },
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ config }] })
      .mockResolvedValueOnce({ rows: [] });
    const db = { query } as unknown as Db;

    const claimed = await claimNext(
      db,
      'project-id',
      'ready-to-develop',
      'worker-1',
      3600,
      'daemon',
      'worker-1',
      { automation: { autoImplement: true } },
    );

    expect(claimed).toBeNull();
    expect(query.mock.calls[1]?.[0]).toContain(
      'metadata @> \'{"automation":{"autoImplement":true}}\'::jsonb',
    );
  });
});

describe('external transition outbox', () => {
  it('enqueues an external transition job for internal moves of Jira tasks', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const config = {
      name: 'transition-test',
      initialState: 'clarify-business',
      doneState: 'done',
      states: {
        'clarify-business': { transitions: ['clarify-technical'] },
        'clarify-technical': {},
        done: {},
      },
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [projectRow({ config, updated_at: now, created_at: now })] })
      .mockResolvedValueOnce({ rows: [taskRow({
        state: 'clarify-business',
        external_provider: 'jira',
        external_id: 'SCRUM-5',
        created_at: now,
        updated_at: now,
      })] })
      .mockResolvedValueOnce({ rows: [{ config }] })
      .mockResolvedValueOnce({ rows: [taskRow({
        state: 'clarify-technical',
        external_provider: 'jira',
        external_id: 'SCRUM-5',
        created_at: now,
        updated_at: now,
      })] })
      .mockResolvedValueOnce({ rows: [{
        id: 'event-1',
        occurred_at: now,
        type: 'task.state_changed',
        project_id: 'project-id',
        task_id: 'task-id',
        run_id: null,
        actor: 'system',
        payload: { from: 'clarify-business', to: 'clarify-technical' },
      }] })
      .mockResolvedValueOnce({ rows: [{
        id: 'job-1',
        provider: 'jira',
        project_id: 'project-id',
        task_id: 'task-id',
        from_state: 'clarify-business',
        to_state: 'clarify-technical',
        requested_by: 'system',
        status: 'pending',
        attempts: 0,
        next_attempt_at: now,
        last_error: null,
        created_at: now,
        updated_at: now,
      }] })
      .mockResolvedValueOnce({ rows: [{
        id: 'event-2',
        occurred_at: now,
        type: 'external_work.transition_queued',
        project_id: 'project-id',
        task_id: 'task-id',
        run_id: null,
        actor: 'system',
        payload: { provider: 'jira', jobId: 'job-1' },
      }] })
      .mockResolvedValueOnce({ rows: [{ config }] });
    const db = { query } as unknown as Db;

    await moveProjectTask(db, 'project-id', '1', 'clarify-technical', { name: 'system', role: 'system' });

    expect(query.mock.calls.some(call => String(call[0]).includes('INSERT INTO work_item_transition_jobs'))).toBe(true);
  });

  it('does not enqueue an external transition job for Jira-originated moves', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const config = {
      name: 'transition-test',
      initialState: 'clarify-business',
      doneState: 'done',
      states: {
        'clarify-business': { transitions: ['clarify-technical'] },
        'clarify-technical': {},
        done: {},
      },
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [projectRow({ config, updated_at: now, created_at: now })] })
      .mockResolvedValueOnce({ rows: [taskRow({
        state: 'clarify-business',
        external_provider: 'jira',
        external_id: 'SCRUM-5',
        created_at: now,
        updated_at: now,
      })] })
      .mockResolvedValueOnce({ rows: [{ config }] })
      .mockResolvedValueOnce({ rows: [taskRow({
        state: 'clarify-technical',
        external_provider: 'jira',
        external_id: 'SCRUM-5',
        created_at: now,
        updated_at: now,
      })] })
      .mockResolvedValueOnce({ rows: [{
        id: 'event-1',
        occurred_at: now,
        type: 'task.state_changed',
        project_id: 'project-id',
        task_id: 'task-id',
        run_id: null,
        actor: 'jira-adapter',
        payload: { from: 'clarify-business', to: 'clarify-technical' },
      }] })
      .mockResolvedValueOnce({ rows: [{ config }] });
    const db = { query } as unknown as Db;

    await moveProjectTask(db, 'project-id', '1', 'clarify-technical', 'jira-adapter');

    expect(query.mock.calls.some(call => String(call[0]).includes('INSERT INTO work_item_transition_jobs'))).toBe(false);
  });
});

describe('claimProjectTask', () => {
  it('renews a lease for the same worker and records source', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const row = taskRow({
      claimed_by: 'worker-1',
      lease_expires_at: new Date('2026-06-22T11:00:00Z'),
      created_at: now,
      updated_at: now,
    });
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [row] })
      .mockResolvedValueOnce({ rows: [{ config: { states: { todo: {} } } }] })
      .mockResolvedValueOnce({ rows: [row], rowCount: 1 })
      .mockResolvedValueOnce({
        rows: [{
          id: '1',
          occurred_at: now,
          type: 'task.claimed',
          project_id: 'project-id',
          task_id: 'task-id',
          run_id: null,
          actor: 'worker-1',
          payload: { worker: 'worker-1', ttlSeconds: 600, source: 'attended-cli' },
        }],
      });
    const db = { query } as unknown as Db;

    const task = await claimProjectTask(db, { projectId: 'project-id', taskKey: 'AB-1' }, 'worker-1', 600, 'attended-cli');

    expect(task.claimedBy).toBe('worker-1');
    expect(query.mock.calls[3]?.[1]?.[5]).toEqual(JSON.stringify({
      worker: 'worker-1',
      ttlSeconds: 600,
      source: 'attended-cli',
    }));
  });

  it('moves a queued task to claim_to while claiming its lease', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const config = {
      name: 'claim-to-test',
      initialState: 'ready-to-develop',
      doneState: 'done',
      states: {
        'ready-to-develop': {
          onEnter: { mode: 'queue' as const, workers: ['agent' as const], claimTo: 'in-progress' },
          transitions: ['in-progress'],
        },
        'in-progress': { transitions: ['done'] },
        done: {},
      },
    };
    const queued = taskRow({
      state: 'ready-to-develop',
      created_at: now,
      updated_at: now,
    });
    const claimed = taskRow({
      state: 'in-progress',
      claimed_by: 'worker-1',
      lease_expires_at: new Date('2026-06-22T11:00:00Z'),
      created_at: now,
      updated_at: now,
    });
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [queued] })
      .mockResolvedValueOnce({ rows: [{ config }] })
      .mockResolvedValueOnce({ rows: [claimed], rowCount: 1 })
      .mockResolvedValueOnce({
        rows: [{
          id: 'state-event',
          occurred_at: now,
          type: 'task.state_changed',
          project_id: 'project-id',
          task_id: 'task-id',
          run_id: null,
          actor: 'worker-1',
          payload: { from: 'ready-to-develop', to: 'in-progress', reason: 'claim' },
        }],
      })
      .mockResolvedValueOnce({ rows: [{ config }] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'claim-event',
          occurred_at: now,
          type: 'task.claimed',
          project_id: 'project-id',
          task_id: 'task-id',
          run_id: null,
          actor: 'worker-1',
          payload: { worker: 'worker-1', ttlSeconds: 600, source: 'attended-cli' },
        }],
      });
    const db = { query } as unknown as Db;

    const task = await claimProjectTask(db, { projectId: 'project-id', taskKey: 'AB-1' }, 'worker-1', 600, 'attended-cli');

    expect(task).toMatchObject({ state: 'in-progress', claimedBy: 'worker-1' });
    expect(query.mock.calls[2]?.[0]).toContain('SET state = COALESCE');
    expect(query.mock.calls[3]?.[1]?.[0]).toBe('task.state_changed');
    expect(query.mock.calls[5]?.[1]?.[0]).toBe('task.claimed');
  });

  it('throws claim_taken when another worker still owns the lease', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const row = taskRow({
      claimed_by: 'worker-a',
      lease_expires_at: new Date('2099-06-22T11:00:00Z'),
      created_at: now,
      updated_at: now,
    });
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [row] });
    const db = { query } as unknown as Db;

    await expect(
      claimProjectTask(db, { projectId: 'project-id', taskKey: 'AB-1' }, 'worker-b')
    ).rejects.toMatchObject({ code: 'claim_taken' });
  });

  it('claims an expired lease for a different worker', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-22T10:00:00Z'));
    try {
      const expired = taskRow({
        claimed_by: 'worker-a',
        lease_expires_at: new Date('2026-06-22T09:00:00Z'),
        created_at: new Date('2026-06-22T08:00:00Z'),
        updated_at: new Date('2026-06-22T09:00:00Z'),
      });
      const claimed = taskRow({
        claimed_by: 'worker-b',
        lease_expires_at: new Date('2026-06-22T11:00:00Z'),
        created_at: new Date('2026-06-22T08:00:00Z'),
        updated_at: new Date('2026-06-22T10:00:00Z'),
      });
      const query = vi.fn()
        .mockResolvedValueOnce({ rows: [expired] })
        .mockResolvedValueOnce({ rows: [{ config: { states: { todo: {} } } }] })
        .mockResolvedValueOnce({ rows: [claimed], rowCount: 1 })
        .mockResolvedValueOnce({
          rows: [{
            id: '1',
            occurred_at: new Date('2026-06-22T10:00:00Z'),
            type: 'task.claimed',
            project_id: 'project-id',
            task_id: 'task-id',
            run_id: null,
            actor: 'worker-b',
            payload: { worker: 'worker-b', ttlSeconds: 3600 },
          }],
        });
      const db = { query } as unknown as Db;

      await expect(claimProjectTask(db, { projectId: 'project-id', taskKey: 'AB-1' }, 'worker-b')).resolves.toMatchObject({
        claimedBy: 'worker-b',
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('moveProjectTask policy gates', () => {
  it('blocks automated principals from leaving a human_approve state', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const config = {
      name: 'exit-test',
      initialState: 'review',
      doneState: 'done',
      states: {
        review: { exit: { requires: 'human_approve' as const, to: 'done' } },
        done: {},
      },
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [projectRow({ config, updated_at: now, created_at: now })] })
      .mockResolvedValueOnce({ rows: [taskRow({ state: 'review', created_at: now, updated_at: now })] })
      .mockResolvedValueOnce({ rows: [{ config }] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'event-1',
          occurred_at: now,
          type: 'exit.requirement_blocked',
          project_id: 'project-id',
          task_id: 'task-id',
          run_id: null,
          actor: 'github-prs-adapter',
          payload: { reason: 'human_approval_required' },
        }],
      });
    const db = { query } as unknown as Db;

    await expect(
      moveProjectTask(db, 'project-id', 'AB-1', 'done', { name: 'github-prs-adapter', role: 'adapter' })
    ).rejects.toThrow('blocked by exit requirement');

    expect(query.mock.calls.some(call => String(call[0]).includes('UPDATE tasks SET state'))).toBe(false);
    expect(query.mock.calls[3]?.[1]?.[0]).toBe('exit.requirement_blocked');
    expect(JSON.parse(String(query.mock.calls[3]?.[1]?.[5]))).toMatchObject({
      from: 'review',
      to: 'done',
      reason: 'human_approval_required',
      requirement: 'human_approve',
      principal: { name: 'github-prs-adapter', role: 'adapter' },
    });
  });

  it('allows human principals to leave a human_approve state', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const config = {
      name: 'exit-test',
      initialState: 'review',
      doneState: 'done',
      states: {
        review: { exit: { requires: 'human_approve' as const, to: 'done' } },
        done: {},
      },
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [projectRow({ config, updated_at: now, created_at: now })] })
      .mockResolvedValueOnce({ rows: [taskRow({ state: 'review', created_at: now, updated_at: now })] })
      .mockResolvedValueOnce({ rows: [{ config }] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'event-1',
          occurred_at: now,
          type: 'exit.requirement_allowed',
          project_id: 'project-id',
          task_id: 'task-id',
          run_id: null,
          actor: 'alice',
          payload: { requirement: 'human_approve' },
        }],
      })
      .mockResolvedValueOnce({ rows: [taskRow({ state: 'done', created_at: now, updated_at: now })] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'event-2',
          occurred_at: now,
          type: 'task.state_changed',
          project_id: 'project-id',
          task_id: 'task-id',
          run_id: null,
          actor: 'alice',
          payload: { from: 'review', to: 'done' },
        }],
      })
      .mockResolvedValueOnce({ rows: [] });
    const db = { query } as unknown as Db;

    const moved = await moveProjectTask(db, 'project-id', 'AB-1', 'done', { name: 'alice', role: 'admin' });

    expect(moved.state).toBe('done');
    expect(query.mock.calls[3]?.[1]?.[0]).toBe('exit.requirement_allowed');
    expect(query.mock.calls.some(call => String(call[0]).includes('UPDATE tasks SET state'))).toBe(true);
  });

  it('blocks leaving a checklist state when required items are missing', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const config = {
      name: 'exit-test',
      initialState: 'review',
      doneState: 'done',
      states: {
        review: { exit: { requires: { checklist: ['qa', 'docs'] }, to: 'done' } },
        done: {},
      },
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [projectRow({ config, updated_at: now, created_at: now })] })
      .mockResolvedValueOnce({ rows: [taskRow({ state: 'review', created_at: now, updated_at: now })] })
      .mockResolvedValueOnce({ rows: [{ config }] })
      .mockResolvedValueOnce({ rows: [{ item: 'qa' }] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'event-1',
          occurred_at: now,
          type: 'exit.requirement_blocked',
          project_id: 'project-id',
          task_id: 'task-id',
          run_id: null,
          actor: 'alice',
          payload: { reason: 'checklist_incomplete' },
        }],
      });
    const db = { query } as unknown as Db;

    await expect(
      moveProjectTask(db, 'project-id', 'AB-1', 'done', { name: 'alice', role: 'admin' })
    ).rejects.toThrow('checklist_incomplete');

    expect(query.mock.calls.some(call => String(call[0]).includes('UPDATE tasks SET state'))).toBe(false);
    expect(JSON.parse(String(query.mock.calls[4]?.[1]?.[5]))).toMatchObject({
      requirement: 'checklist',
      requiredItems: ['qa', 'docs'],
      checkedItems: ['qa'],
      missingItems: ['docs'],
    });
  });

  it('allows leaving a checklist state when all required items are checked', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const config = {
      name: 'exit-test',
      initialState: 'review',
      doneState: 'done',
      states: {
        review: { exit: { requires: { checklist: ['qa', 'docs'] }, to: 'done' } },
        done: {},
      },
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [projectRow({ config, updated_at: now, created_at: now })] })
      .mockResolvedValueOnce({ rows: [taskRow({ state: 'review', created_at: now, updated_at: now })] })
      .mockResolvedValueOnce({ rows: [{ config }] })
      .mockResolvedValueOnce({ rows: [{ item: 'qa' }, { item: 'docs' }] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'event-1',
          occurred_at: now,
          type: 'exit.requirement_allowed',
          project_id: 'project-id',
          task_id: 'task-id',
          run_id: null,
          actor: 'alice',
          payload: { requirement: 'checklist' },
        }],
      })
      .mockResolvedValueOnce({ rows: [taskRow({ state: 'done', created_at: now, updated_at: now })] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'event-2',
          occurred_at: now,
          type: 'task.state_changed',
          project_id: 'project-id',
          task_id: 'task-id',
          run_id: null,
          actor: 'alice',
          payload: { from: 'review', to: 'done' },
        }],
      })
      .mockResolvedValueOnce({ rows: [] });
    const db = { query } as unknown as Db;

    const moved = await moveProjectTask(db, 'project-id', 'AB-1', 'done', { name: 'alice', role: 'admin' });

    expect(moved.state).toBe('done');
    expect(JSON.parse(String(query.mock.calls[4]?.[1]?.[5]))).toMatchObject({
      requirement: 'checklist',
      missingItems: [],
    });
  });

  it('blocks completeProjectTask from crossing a human_approve state for automation', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const config = {
      name: 'exit-test',
      initialState: 'review',
      doneState: 'done',
      states: {
        review: { exit: { requires: 'human_approve' as const, to: 'done' } },
        done: {},
      },
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [taskRow({ state: 'review', created_at: now, updated_at: now })] })
      .mockResolvedValueOnce({ rows: [{ config }] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'event-1',
          occurred_at: now,
          type: 'exit.requirement_blocked',
          project_id: 'project-id',
          task_id: 'task-id',
          run_id: null,
          actor: 'runner-1',
          payload: { reason: 'human_approval_required' },
        }],
      });
    const db = { query } as unknown as Db;

    await expect(
      completeProjectTask(db, { projectId: 'project-id', taskKey: 'AB-1' }, { name: 'runner-1', role: 'worker' })
    ).rejects.toThrow('human_approval_required');

    expect(query.mock.calls.some(call => String(call[0]).includes('UPDATE tasks'))).toBe(false);
  });

  it('blocks transition to done before updating state when verify is missing', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const config = {
      name: 'policy-test',
      initialState: 'review',
      doneState: 'done',
      states: {
        review: { transitions: ['done'] },
        done: {},
      },
      policyGates: {
        requireGreenVerify: true,
        requireHumanApproval: true,
        targetStates: ['done'],
      },
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [projectRow({ config, updated_at: now, created_at: now })] })
      .mockResolvedValueOnce({ rows: [taskRow({ state: 'review', created_at: now, updated_at: now })] })
      .mockResolvedValueOnce({ rows: [{ config }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'event-1',
          occurred_at: now,
          type: 'policy.blocked',
          project_id: 'project-id',
          task_id: 'task-id',
          run_id: null,
          actor: 'alice',
          payload: { reasons: ['missing_green_verify'] },
        }],
      });
    const db = { query } as unknown as Db;

    await expect(moveProjectTask(db, 'project-id', 'AB-1', 'done', 'alice')).rejects.toThrow(
      'blocked by policy'
    );

    expect(query.mock.calls.some(call => String(call[0]).includes('UPDATE tasks SET state'))).toBe(false);
    expect(query.mock.calls[4]?.[1]?.[0]).toBe('policy.blocked');
    expect(JSON.parse(String(query.mock.calls[4]?.[1]?.[5]))).toMatchObject({
      from: 'review',
      to: 'done',
      reasons: ['missing_green_verify'],
    });
  });

  it('blocks completeProjectTask with the same policy gates before updating state', async () => {
    const now = new Date('2026-06-22T10:00:00Z');
    const config = {
      name: 'policy-test',
      initialState: 'review',
      doneState: 'done',
      states: {
        review: { transitions: ['done'] },
        done: {},
      },
      policyGates: {
        requireGreenVerify: true,
        targetStates: ['done'],
      },
    };
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [taskRow({ state: 'review', created_at: now, updated_at: now })] })
      .mockResolvedValueOnce({ rows: [{ config }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: 'event-1',
          occurred_at: now,
          type: 'policy.blocked',
          project_id: 'project-id',
          task_id: 'task-id',
          run_id: null,
          actor: 'alice',
          payload: { reasons: ['missing_green_verify'] },
        }],
      });
    const db = { query } as unknown as Db;

    await expect(completeProjectTask(db, { projectId: 'project-id', taskKey: 'AB-1' }, 'alice')).rejects.toThrow(
      'blocked by policy'
    );

    expect(query.mock.calls.some(call => String(call[0]).includes('UPDATE tasks'))).toBe(false);
    expect(query.mock.calls[3]?.[1]?.[0]).toBe('policy.blocked');
    expect(JSON.parse(String(query.mock.calls[3]?.[1]?.[5]))).toMatchObject({
      from: 'review',
      to: 'done',
      reasons: ['missing_green_verify'],
    });
  });
});

function taskRow(overrides: Partial<{
  id: string;
  project_id: string;
  key: string;
  title: string;
  description: string;
  state: string;
  metadata: Record<string, unknown>;
  external_provider: string | null;
  external_id: string | null;
  external_deleted_at: Date | null;
  claimed_by: string | null;
  lease_expires_at: Date | null;
  created_at: Date;
  updated_at: Date;
}> = {}) {
  const now = new Date('2026-06-22T10:00:00Z');
  return {
    id: 'task-id',
    project_id: 'project-id',
    key: 'AB-1',
    title: 'Task',
    description: '',
    state: 'todo',
    metadata: {},
    external_provider: null,
    external_id: null,
    external_deleted_at: null,
    claimed_by: null,
    lease_expires_at: null,
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

function projectRow(overrides: Partial<{
  id: string;
  organization_id: string;
  name: string;
  slug: string;
  template_key: string | null;
  config: object;
  config_yaml: string;
  created_at: Date;
  updated_at: Date;
}> = {}) {
  const now = new Date('2026-06-22T10:00:00Z');
  return {
    id: 'project-id',
    organization_id: 'org-id',
    name: 'Project',
    slug: 'project',
    template_key: null,
    config: {},
    config_yaml: '',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}
