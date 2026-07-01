import { addComment } from '../comments.js';
import { ConflictError, NotFoundError } from '../errors.js';
import { listEvents } from '../events.js';
import { getProjectTask, type ProjectTaskRef } from './taskUseCases.js';
import type { Comment, Db, EventRow } from '../types.js';

export type ClarificationThreadStatus = 'open' | 'answered';

export interface ClarificationThread {
  threadId: string;
  status: ClarificationThreadStatus;
  workflow: string | null;
  agentProfileKey: string | null;
  audience: string | null;
  question: string | null;
  askedBy: string | null;
  answeredBy: string | null;
  openedByRunId: string | null;
  closedByRunId: string | null;
  askedCommentId: string | null;
  answeredCommentId: string | null;
  openedAt: Date | null;
  answeredAt: Date | null;
}

export interface ClarificationThreadProjection {
  taskKey: string;
  openThread: ClarificationThread | null;
  threads: ClarificationThread[];
}

export async function getClarificationThreadProjection(
  db: Db,
  ref: ProjectTaskRef,
): Promise<ClarificationThreadProjection> {
  const task = await getProjectTask(db, ref);
  if (!task) throw new NotFoundError(`Task '${ref.taskKey}' not found in project '${ref.projectId}'`);
  const events = await listEvents(db, { projectId: ref.projectId, taskKey: ref.taskKey, limit: 1000 });
  const threads = projectClarificationThreads(events);
  return {
    taskKey: ref.taskKey,
    openThread: threads.find(thread => thread.status === 'open') ?? null,
    threads,
  };
}

export async function answerClarificationThread(
  db: Db,
  input: ProjectTaskRef & {
    threadId: string;
    body: string;
    author: string;
    externalId?: string;
  },
): Promise<{ comment: Comment | null; projection: ClarificationThreadProjection }> {
  const before = await getClarificationThreadProjection(db, input);
  const thread = before.threads.find(candidate => candidate.threadId === input.threadId);
  if (!thread || thread.status !== 'open') {
    throw new ConflictError(`Clarification thread '${input.threadId}' is not open`);
  }
  const taskRef = { projectId: input.projectId, taskKey: input.taskKey };
  const comment = await addComment(db, taskRef, {
    author: input.author,
    body: input.body,
    externalId: input.externalId,
  });
  const projection = await getClarificationThreadProjection(db, taskRef);
  return { comment, projection };
}

function projectClarificationThreads(events: EventRow[]): ClarificationThread[] {
  const threads = new Map<string, ClarificationThread>();
  for (const event of events) {
    if (event.type !== 'clarification.question_opened' && event.type !== 'clarification.question_answered') continue;
    const threadId = stringPayload(event.payload, 'threadId');
    if (!threadId) continue;
    const existing = threads.get(threadId) ?? emptyThread(threadId);
    if (event.type === 'clarification.question_opened') {
      threads.set(threadId, {
        ...existing,
        status: 'open',
        workflow: stringPayload(event.payload, 'workflow'),
        agentProfileKey: stringPayload(event.payload, 'agentProfileKey'),
        audience: stringPayload(event.payload, 'audience'),
        question: stringPayload(event.payload, 'question'),
        askedBy: event.actor,
        answeredBy: null,
        openedByRunId: stringPayload(event.payload, 'runId') ?? event.runId,
        closedByRunId: null,
        askedCommentId: stringPayload(event.payload, 'askedCommentId'),
        answeredCommentId: null,
        openedAt: event.occurredAt,
        answeredAt: null,
      });
      continue;
    }
    threads.set(threadId, {
      ...existing,
      status: 'answered',
      answeredBy: event.actor,
      closedByRunId: stringPayload(event.payload, 'resumeRunId') ?? event.runId,
      answeredCommentId: stringPayload(event.payload, 'answeredCommentId'),
      answeredAt: event.occurredAt,
    });
  }
  return [...threads.values()].sort((a, b) => {
    const aTime = a.openedAt?.getTime() ?? 0;
    const bTime = b.openedAt?.getTime() ?? 0;
    return bTime - aTime;
  });
}

function emptyThread(threadId: string): ClarificationThread {
  return {
    threadId,
    status: 'open',
    workflow: null,
    agentProfileKey: null,
    audience: null,
    question: null,
    askedBy: null,
    answeredBy: null,
    openedByRunId: null,
    closedByRunId: null,
    askedCommentId: null,
    answeredCommentId: null,
    openedAt: null,
    answeredAt: null,
  };
}

function stringPayload(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}
