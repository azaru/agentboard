import type { Db } from '../types.js';
import { getProjectWorkflow } from '../projectWorkflow.js';

const METRIC_EVENT_TYPES = [
  'run.created',
  'pr.opened',
  'task.state_changed',
  'workflow.verify_passed',
  'workflow.verify_failed',
  'clarification.question_opened',
  'clarification.question_answered',
];

export interface ProjectMetrics {
  windowDays: number;
  generatedAt: string;
  runsTotal: number;
  runsReachedPr: number;
  runToPrRate: number | null;
  prsTotal: number;
  prsVerifiedGreen: number | null;
  verifyPassRate: number | null;
  reopens: number;
  clarifyToPrMedianSeconds: number | null;
  waitingOnHumanAge: WaitingOnHumanAgeMetrics;
}

export interface WaitingOnHumanAgeMetrics {
  openCount: number;
  p50Seconds: number | null;
  p95Seconds: number | null;
}

export interface MetricsEvent {
  type: string;
  occurredAt: Date;
  taskId: string | null;
  runId: string | null;
  payload: Record<string, unknown>;
}

export interface ComputeMetricsOptions {
  windowStart: Date;
  windowEnd: Date;
  doneState: string | null;
  gateStates: string[];
}

type MetricsEventRow = {
  id: string;
  occurred_at: Date;
  type: string;
  task_id: string | null;
  run_id: string | null;
  payload: Record<string, unknown>;
};

export function computeProjectMetrics(
  events: MetricsEvent[],
  opts: ComputeMetricsOptions
): Omit<ProjectMetrics, 'windowDays' | 'generatedAt'> {
  const runsTotal = events.filter(event => event.type === 'run.created').length;
  const reachedRunIds = new Set(
    events
      .filter(event => event.type === 'pr.opened' && event.runId !== null)
      .map(event => event.runId as string)
  );
  const runsReachedPr = reachedRunIds.size;
  const prsTotal = events.filter(event => event.type === 'pr.opened').length;
  const verifyPassed = events.filter(event => event.type === 'workflow.verify_passed');
  const verifyFailed = events.filter(event => event.type === 'workflow.verify_failed');
  const verifyEventsTotal = verifyPassed.length + verifyFailed.length;
  const prRunIds = new Set(
    events
      .filter(event => event.type === 'pr.opened' && event.runId !== null)
      .map(event => event.runId as string)
  );
  const verifiedGreenRunIds = new Set(
    verifyPassed
      .filter(event => event.runId !== null && prRunIds.has(event.runId))
      .map(event => event.runId as string)
  );
  const reopens = countReopens(events, opts);
  const clarifyToPrMedianSeconds = computeClarifyToPrMedianSeconds(events);
  const waitingOnHumanAge = computeWaitingOnHumanAgeMetrics(events, opts.windowEnd);

  return {
    runsTotal,
    runsReachedPr,
    runToPrRate: runsTotal > 0 ? runsReachedPr / runsTotal : null,
    prsTotal,
    prsVerifiedGreen: verifyEventsTotal > 0 ? verifiedGreenRunIds.size : null,
    verifyPassRate: verifyEventsTotal > 0 ? verifyPassed.length / verifyEventsTotal : null,
    reopens,
    clarifyToPrMedianSeconds,
    waitingOnHumanAge,
  };
}

export async function getProjectMetrics(
  pool: Db,
  input: { projectId: string; windowDays?: number; now?: Date }
): Promise<ProjectMetrics> {
  const windowDays = input.windowDays ?? 30;
  const windowEnd = input.now ?? new Date();
  const windowStart = new Date(windowEnd.getTime() - windowDays * 24 * 60 * 60 * 1000);
  const workflow = await getProjectWorkflow(pool, input.projectId);
  const doneState = workflow?.config.doneState ?? null;
  const gateStates = doneState && workflow
    ? Object.entries(workflow.config.states)
        .filter(([, state]) => state.exit?.to === doneState || state.transitions?.includes(doneState))
        .map(([stateId]) => stateId)
    : [];

  const res = await pool.query<MetricsEventRow>(
    `SELECT id, occurred_at, type, task_id, run_id, payload
     FROM events
     WHERE project_id = $1
       AND occurred_at >= $2
       AND occurred_at <= $3
       AND type = ANY($4)
     ORDER BY occurred_at ASC`,
    [input.projectId, windowStart, windowEnd, METRIC_EVENT_TYPES]
  );

  const metrics = computeProjectMetrics(res.rows.map(rowToMetricsEvent), {
    windowStart,
    windowEnd,
    doneState,
    gateStates,
  });

  return {
    windowDays,
    generatedAt: windowEnd.toISOString(),
    ...metrics,
  };
}

function countReopens(events: MetricsEvent[], opts: ComputeMetricsOptions): number {
  return events.filter(event => {
    if (event.type !== 'task.state_changed') return false;
    if (event.payload['migration'] === true) return false;
    const from = event.payload['from'];
    const to = event.payload['to'];
    if (typeof from !== 'string' || typeof to !== 'string') return false;

    if (opts.gateStates.length === 0) {
      return from === 'review' && to !== 'done';
    }

    return opts.gateStates.includes(from) && to !== from && to !== opts.doneState;
  }).length;
}

function computeClarifyToPrMedianSeconds(events: MetricsEvent[]): number | null {
  const latestPrByTask = new Map<string, Date>();
  for (const event of events) {
    if (event.type !== 'pr.opened' || !event.taskId) continue;
    const current = latestPrByTask.get(event.taskId);
    if (!current || event.occurredAt > current) latestPrByTask.set(event.taskId, event.occurredAt);
  }

  const durations: number[] = [];
  for (const [taskId, cycleEnd] of latestPrByTask.entries()) {
    let clarifyStart: Date | null = null;
    for (const event of events) {
      if (event.type !== 'run.created' || event.taskId !== taskId || event.occurredAt > cycleEnd) continue;
      if (event.payload['workflow'] !== 'clarify' && event.payload['capability'] !== 'clarify') continue;
      if (!clarifyStart || event.occurredAt > clarifyStart) clarifyStart = event.occurredAt;
    }
    if (clarifyStart) durations.push((cycleEnd.getTime() - clarifyStart.getTime()) / 1000);
  }

  if (durations.length === 0) return null;
  durations.sort((a, b) => a - b);
  // Lower-mid is intentionally stable for even counts: [100, 200] reports 100.
  return durations[Math.floor((durations.length - 1) / 2)]!;
}

export function computeWaitingOnHumanAgeMetrics(
  events: Array<Pick<MetricsEvent, 'type' | 'occurredAt' | 'taskId' | 'payload'>>,
  now: Date,
): WaitingOnHumanAgeMetrics {
  const opened = new Map<string, { taskId: string | null; openedAt: Date }>();
  const durations: number[] = [];

  for (const event of events) {
    if (event.type !== 'clarification.question_opened' && event.type !== 'clarification.question_answered') continue;
    const threadId = threadIdFromPayload(event.payload);
    if (!threadId) continue;
    const key = `${event.taskId ?? ''}:${threadId}`;
    if (event.type === 'clarification.question_opened') {
      opened.set(key, { taskId: event.taskId, openedAt: event.occurredAt });
      continue;
    }
    const existing = opened.get(key);
    if (!existing) continue;
    durations.push(Math.max(0, Math.floor((event.occurredAt.getTime() - existing.openedAt.getTime()) / 1000)));
    opened.delete(key);
  }

  for (const open of opened.values()) {
    durations.push(Math.max(0, Math.floor((now.getTime() - open.openedAt.getTime()) / 1000)));
  }

  return {
    openCount: opened.size,
    p50Seconds: percentile(durations, 0.5),
    p95Seconds: percentile(durations, 0.95),
  };
}

function threadIdFromPayload(payload: Record<string, unknown>): string | null {
  const value = payload['threadId'];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function percentile(values: number[], quantile: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * quantile) - 1);
  return sorted[index]!;
}

function rowToMetricsEvent(row: MetricsEventRow): MetricsEvent {
  return {
    type: row.type,
    occurredAt: row.occurred_at,
    taskId: row.task_id,
    runId: row.run_id,
    payload: row.payload,
  };
}
