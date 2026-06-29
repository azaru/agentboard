import { describe, expect, it } from 'vitest';
import { computeProjectAdoption, type AdoptionEvent } from './index.js';

const baseTime = new Date('2026-06-25T10:00:00.000Z');

function event(input: Partial<AdoptionEvent> & { type: string }): AdoptionEvent {
  return {
    type: input.type,
    occurredAt: input.occurredAt ?? baseTime,
    taskId: input.taskId ?? null,
    actor: input.actor ?? 'system',
    payload: input.payload ?? {},
  };
}

describe('computeProjectAdoption', () => {
  it('separates attended CLI adoption from daemon and unknown claims', () => {
    const adoption = computeProjectAdoption([
      event({
        type: 'task.claimed',
        taskId: 'task-1',
        actor: 'alice',
        payload: { worker: 'alice', source: 'attended-cli' },
      }),
      event({
        type: 'task.claimed',
        taskId: 'task-2',
        actor: 'runner',
        payload: { worker: 'runner', source: 'daemon' },
      }),
      event({
        type: 'task.claimed',
        taskId: 'task-3',
        actor: 'legacy',
        payload: { worker: 'legacy' },
      }),
      event({ type: 'task.state_changed', taskId: 'task-1', payload: { from: 'review', to: 'done' } }),
      event({ type: 'task.state_changed', taskId: 'task-2', payload: { from: 'review', to: 'done' } }),
      event({
        type: 'workflow.verify_passed',
        taskId: 'task-1',
        payload: { source: 'attended-cli' },
      }),
      event({
        type: 'workflow.verify_failed',
        taskId: 'task-2',
        payload: { source: 'daemon' },
      }),
      event({
        type: 'clarification.question_opened',
        occurredAt: new Date('2026-06-25T09:00:00.000Z'),
        taskId: 'task-1',
        payload: { threadId: 'task-1:clarify' },
      }),
    ], { documents: 2, acceptedDecisions: 1 }, { now: baseTime });

    expect(adoption).toMatchObject({
      attendedWorkersActive: 1,
      attendedTasksClaimed: 1,
      attendedTasksCompleted: 1,
      attendedVerifyPassed: 1,
      attendedVerifyFailed: 0,
      attendedVerifyPassRate: 1,
      memoryDocuments: 2,
      acceptedDecisions: 1,
      memoryAccumulating: true,
      waitingOnHumanOpenCount: 1,
      waitingOnHumanAgeP50Seconds: 3600,
      waitingOnHumanAgeP95Seconds: 3600,
    });
  });

  it('uses the configured done state when projecting attended completions', () => {
    const adoption = computeProjectAdoption([
      event({
        type: 'task.claimed',
        taskId: 'task-1',
        actor: 'alice',
        payload: { worker: 'alice', source: 'attended-cli' },
      }),
      event({ type: 'task.state_changed', taskId: 'task-1', payload: { from: 'review', to: 'closed' } }),
      event({ type: 'task.state_changed', taskId: 'task-2', payload: { from: 'review', to: 'done' } }),
    ], { documents: 0, acceptedDecisions: 0 }, { doneState: 'closed' });

    expect(adoption.attendedTasksCompleted).toBe(1);
  });

  it('uses null when adoption or memory signals are absent', () => {
    const adoption = computeProjectAdoption([], {
      documents: null,
      acceptedDecisions: null,
    });

    expect(adoption).toMatchObject({
      attendedWorkersActive: 0,
      attendedTasksClaimed: 0,
      attendedTasksCompleted: 0,
      attendedVerifyPassed: 0,
      attendedVerifyFailed: 0,
      attendedVerifyPassRate: null,
      memoryDocuments: null,
      acceptedDecisions: null,
      memoryAccumulating: null,
      waitingOnHumanOpenCount: 0,
      waitingOnHumanAgeP50Seconds: null,
      waitingOnHumanAgeP95Seconds: null,
    });
  });
});
