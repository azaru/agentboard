import type { Db } from '../types.js';
import { getProjectWorkflow } from '../projectWorkflow.js';
import { computeWaitingOnHumanAgeMetrics } from './projectMetrics.js';

const ADOPTION_EVENT_TYPES = [
  'task.claimed',
  'task.state_changed',
  'workflow.verify_passed',
  'workflow.verify_failed',
  'clarification.question_opened',
  'clarification.question_answered',
];

export interface ProjectAdoption {
  windowDays: number;
  generatedAt: string;
  attendedWorkersActive: number;
  attendedTasksClaimed: number;
  attendedTasksCompleted: number;
  attendedVerifyPassed: number;
  attendedVerifyFailed: number;
  attendedVerifyPassRate: number | null;
  memoryDocuments: number | null;
  acceptedDecisions: number | null;
  memoryAccumulating: boolean | null;
  waitingOnHumanOpenCount: number;
  waitingOnHumanAgeP50Seconds: number | null;
  waitingOnHumanAgeP95Seconds: number | null;
}

export interface AdoptionEvent {
  type: string;
  occurredAt: Date;
  taskId: string | null;
  actor: string;
  payload: Record<string, unknown>;
}

type AdoptionEventRow = {
  occurred_at: Date;
  type: string;
  task_id: string | null;
  actor: string;
  payload: Record<string, unknown>;
};

function eventSource(event: AdoptionEvent): string {
  const source = event.payload['source'];
  return typeof source === 'string' && source.trim() ? source : 'unknown';
}

export function computeProjectAdoption(
  events: AdoptionEvent[],
  memory: { documents: number | null; acceptedDecisions: number | null },
  options: { doneState?: string; now?: Date } = {},
): Omit<ProjectAdoption, 'windowDays' | 'generatedAt'> {
  const doneState = options.doneState ?? 'done';
  const attendedClaims = events.filter(event =>
    event.type === 'task.claimed' && eventSource(event) === 'attended-cli'
  );
  const attendedClaimedTaskIds = new Set(
    attendedClaims
      .map(event => event.taskId)
      .filter((taskId): taskId is string => typeof taskId === 'string' && taskId.length > 0)
  );
  const attendedWorkers = new Set(
    attendedClaims
      .map(event => String(event.payload['worker'] ?? event.actor ?? '').trim())
      .filter(Boolean)
  );
  const attendedCompletedTaskIds = new Set(
    events
      .filter(event =>
        event.type === 'task.state_changed'
        && event.payload['to'] === doneState
        && event.taskId
        && attendedClaimedTaskIds.has(event.taskId)
      )
      .map(event => event.taskId as string)
  );
  const attendedVerifyPassed = events.filter(event =>
    event.type === 'workflow.verify_passed' && eventSource(event) === 'attended-cli'
  ).length;
  const attendedVerifyFailed = events.filter(event =>
    event.type === 'workflow.verify_failed' && eventSource(event) === 'attended-cli'
  ).length;
  const attendedVerifyTotal = attendedVerifyPassed + attendedVerifyFailed;
  const memorySignals = [memory.documents, memory.acceptedDecisions]
    .filter((value): value is number => typeof value === 'number');
  const waitingOnHumanAge = computeWaitingOnHumanAgeMetrics(events, options.now ?? new Date());

  return {
    attendedWorkersActive: attendedWorkers.size,
    attendedTasksClaimed: attendedClaimedTaskIds.size,
    attendedTasksCompleted: attendedCompletedTaskIds.size,
    attendedVerifyPassed,
    attendedVerifyFailed,
    attendedVerifyPassRate: attendedVerifyTotal > 0 ? attendedVerifyPassed / attendedVerifyTotal : null,
    memoryDocuments: memory.documents,
    acceptedDecisions: memory.acceptedDecisions,
    memoryAccumulating: memorySignals.length > 0
      ? memorySignals.some(value => value > 0)
      : null,
    waitingOnHumanOpenCount: waitingOnHumanAge.openCount,
    waitingOnHumanAgeP50Seconds: waitingOnHumanAge.p50Seconds,
    waitingOnHumanAgeP95Seconds: waitingOnHumanAge.p95Seconds,
  };
}

export async function getProjectAdoption(
  pool: Db,
  input: { projectId: string; windowDays?: number; now?: Date }
): Promise<ProjectAdoption> {
  const windowDays = input.windowDays ?? 30;
  const windowEnd = input.now ?? new Date();
  const windowStart = new Date(windowEnd.getTime() - windowDays * 24 * 60 * 60 * 1000);
  const workflow = await getProjectWorkflow(pool, input.projectId);
  const doneState = workflow?.config.doneState ?? 'done';

  const [events, docs, decisions] = await Promise.all([
    pool.query<AdoptionEventRow>(
      `SELECT occurred_at, type, task_id, actor, payload
       FROM events
       WHERE project_id = $1
         AND occurred_at >= $2
         AND occurred_at <= $3
         AND type = ANY($4)
       ORDER BY occurred_at ASC`,
      [input.projectId, windowStart, windowEnd, ADOPTION_EVENT_TYPES]
    ),
    pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM documentation_documents
       WHERE project_id = $1
         AND deleted_at IS NULL`,
      [input.projectId]
    ),
    pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM design_decisions
       WHERE project_id = $1
         AND status = 'accepted'
         AND deleted_at IS NULL`,
      [input.projectId]
    ),
  ]);

  const adoption = computeProjectAdoption(events.rows.map(rowToAdoptionEvent), {
    documents: Number(docs.rows[0]?.count ?? 0),
    acceptedDecisions: Number(decisions.rows[0]?.count ?? 0),
  }, {
    doneState,
    now: windowEnd,
  });

  return {
    windowDays,
    generatedAt: windowEnd.toISOString(),
    ...adoption,
  };
}

function rowToAdoptionEvent(row: AdoptionEventRow): AdoptionEvent {
  return {
    type: row.type,
    occurredAt: row.occurred_at,
    taskId: row.task_id,
    actor: row.actor,
    payload: row.payload,
  };
}
