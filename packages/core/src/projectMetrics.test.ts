import { describe, expect, it } from 'vitest';
import { computeProjectMetrics, type MetricsEvent } from './application/projectMetrics.js';

const baseTime = new Date('2026-06-25T10:00:00.000Z');
const opts = {
  windowStart: baseTime,
  windowEnd: new Date('2026-06-25T11:00:00.000Z'),
  doneState: 'done',
  gateStates: ['review'],
};

function at(seconds: number): Date {
  return new Date(baseTime.getTime() + seconds * 1000);
}

function event(input: Partial<MetricsEvent> & { type: string; occurredAt?: Date }): MetricsEvent {
  return {
    type: input.type,
    occurredAt: input.occurredAt ?? baseTime,
    taskId: input.taskId ?? null,
    runId: input.runId ?? null,
    payload: input.payload ?? {},
  };
}

describe('computeProjectMetrics', () => {
  it('counts runs and PRs correctly', () => {
    const metrics = computeProjectMetrics([
      event({ type: 'run.created', runId: 'run-1' }),
      event({ type: 'run.created', runId: 'run-2' }),
      event({ type: 'run.created', runId: 'run-3' }),
      event({ type: 'pr.opened', runId: 'run-1' }),
      event({ type: 'pr.opened', runId: 'run-2' }),
    ], opts);

    expect(metrics.runsTotal).toBe(3);
    expect(metrics.runsReachedPr).toBe(2);
    expect(metrics.runToPrRate).toBeCloseTo(2 / 3);
    expect(metrics.prsTotal).toBe(2);
  });

  it('does not count queued PR outbox jobs as opened PRs', () => {
    const metrics = computeProjectMetrics([
      event({ type: 'run.created', runId: 'run-1' }),
      event({ type: 'pr.open_queued', runId: 'run-1' }),
    ], opts);

    expect(metrics.runsReachedPr).toBe(0);
    expect(metrics.runToPrRate).toBe(0);
    expect(metrics.prsTotal).toBe(0);
  });

  it('runToPrRate is null when runsTotal is 0', () => {
    const metrics = computeProjectMetrics([], opts);

    expect(metrics.runsTotal).toBe(0);
    expect(metrics.runToPrRate).toBeNull();
    expect(metrics.waitingOnHumanAge).toEqual({
      openCount: 0,
      p50Seconds: null,
      p95Seconds: null,
    });
  });

  it('reopens counts backward gate transitions', () => {
    const metrics = computeProjectMetrics([
      event({ type: 'task.state_changed', payload: { from: 'review', to: 'in-progress' } }),
    ], opts);

    expect(metrics.reopens).toBe(1);
  });

  it('reopens excludes migration:true events', () => {
    const metrics = computeProjectMetrics([
      event({ type: 'task.state_changed', payload: { from: 'review', to: 'in-progress', migration: true } }),
    ], opts);

    expect(metrics.reopens).toBe(0);
  });

  it('reopens excludes forward transitions to doneState', () => {
    const metrics = computeProjectMetrics([
      event({ type: 'task.state_changed', payload: { from: 'review', to: 'done' } }),
    ], opts);

    expect(metrics.reopens).toBe(0);
  });

  it('clarifyToPrMedianSeconds: single qualifying task', () => {
    const metrics = computeProjectMetrics([
      event({
        type: 'run.created',
        occurredAt: at(10),
        taskId: 'task-1',
        runId: 'run-1',
        payload: { workflow: 'clarify' },
      }),
      event({ type: 'pr.opened', occurredAt: at(70), taskId: 'task-1', runId: 'run-1' }),
    ], opts);

    expect(metrics.clarifyToPrMedianSeconds).toBe(60);
  });

  it('clarifyToPrMedianSeconds: median lower-mid for even count', () => {
    const metrics = computeProjectMetrics([
      event({
        type: 'run.created',
        occurredAt: at(0),
        taskId: 'task-1',
        runId: 'run-1',
        payload: { workflow: 'clarify' },
      }),
      event({ type: 'pr.opened', occurredAt: at(100), taskId: 'task-1', runId: 'run-1' }),
      event({
        type: 'run.created',
        occurredAt: at(0),
        taskId: 'task-2',
        runId: 'run-2',
        payload: { capability: 'clarify' },
      }),
      event({ type: 'pr.opened', occurredAt: at(200), taskId: 'task-2', runId: 'run-2' }),
    ], opts);

    expect(metrics.clarifyToPrMedianSeconds).toBe(100);
  });

  it('clarifyToPrMedianSeconds is null when no clarify run exists for qualifying tasks', () => {
    const metrics = computeProjectMetrics([
      event({
        type: 'run.created',
        occurredAt: at(0),
        taskId: 'task-1',
        runId: 'run-1',
        payload: { workflow: 'implement' },
      }),
      event({ type: 'pr.opened', occurredAt: at(100), taskId: 'task-1', runId: 'run-1' }),
    ], opts);

    expect(metrics.clarifyToPrMedianSeconds).toBeNull();
  });

  it('verifyPassRate reports passed over passed plus failed verify events', () => {
    const metrics = computeProjectMetrics([
      event({ type: 'workflow.verify_passed', runId: 'run-1' }),
      event({ type: 'workflow.verify_passed', runId: 'run-2' }),
      event({ type: 'workflow.verify_failed', runId: 'run-3' }),
    ], opts);

    expect(metrics.verifyPassRate).toBeCloseTo(2 / 3);
  });

  it('reports waiting-on-human age percentiles from clarification threads', () => {
    const metrics = computeProjectMetrics([
      event({
        type: 'clarification.question_opened',
        occurredAt: at(0),
        taskId: 'task-1',
        payload: { threadId: 'task-1:clarify' },
      }),
      event({
        type: 'clarification.question_answered',
        occurredAt: at(120),
        taskId: 'task-1',
        payload: { threadId: 'task-1:clarify' },
      }),
      event({
        type: 'clarification.question_opened',
        occurredAt: at(60),
        taskId: 'task-2',
        payload: { threadId: 'task-2:clarify' },
      }),
    ], opts);

    expect(metrics.waitingOnHumanAge).toEqual({
      openCount: 1,
      p50Seconds: 120,
      p95Seconds: 3540,
    });
  });

  it('prsVerifiedGreen counts verified green runs with opened PRs', () => {
    const metrics = computeProjectMetrics([
      event({ type: 'workflow.verify_passed', runId: 'run-1' }),
      event({ type: 'pr.opened', runId: 'run-1' }),
      event({ type: 'workflow.verify_passed', runId: 'run-2' }),
      event({ type: 'pr.opened', runId: 'run-3' }),
      event({ type: 'workflow.verify_failed', runId: 'run-4' }),
      event({ type: 'pr.opened', runId: 'run-4' }),
    ], opts);

    expect(metrics.prsVerifiedGreen).toBe(1);
  });

  it('prsVerifiedGreen and verifyPassRate are null when no verify events exist', () => {
    const metrics = computeProjectMetrics([
      event({ type: 'run.created', runId: 'run-1' }),
      event({ type: 'pr.opened', runId: 'run-1' }),
    ], opts);

    expect(metrics.prsVerifiedGreen).toBeNull();
    expect(metrics.verifyPassRate).toBeNull();
  });
});
