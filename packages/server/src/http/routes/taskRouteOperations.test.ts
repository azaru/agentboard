import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyReply } from 'fastify';
import type { Pool } from 'pg';
import type {
  Comment as CoreComment,
  CommentMirrorPlanner,
  ContextDoc as CoreContextDoc,
  Run as CoreRun,
  Task as CoreTask,
} from '@agentboard/core';

const addTaskCommentAndQueueMirrorsMock = vi.fn();
const attachProjectTaskContextMock = vi.fn();
const claimProjectTaskMock = vi.fn();
const completeProjectTaskMock = vi.fn();
const createProjectTaskRunMock = vi.fn();
const getProjectTaskContextMock = vi.fn();
const getProjectTaskDetailMock = vi.fn();
const listProjectTaskCommentsMock = vi.fn();
const releaseProjectTaskMock = vi.fn();

vi.mock('@agentboard/core', async () => {
  const actual = await vi.importActual<typeof import('@agentboard/core')>('@agentboard/core');
  return {
    ...actual,
    addTaskCommentAndQueueMirrors: addTaskCommentAndQueueMirrorsMock,
    attachProjectTaskContext: attachProjectTaskContextMock,
    claimProjectTask: claimProjectTaskMock,
    completeProjectTask: completeProjectTaskMock,
    createProjectTaskRun: createProjectTaskRunMock,
    getProjectTaskContext: getProjectTaskContextMock,
    getProjectTaskDetail: getProjectTaskDetailMock,
    listProjectTaskComments: listProjectTaskCommentsMock,
    releaseProjectTask: releaseProjectTaskMock,
  };
});

const {
  sendAddTaskComment,
  sendAttachTaskContext,
  sendClaimTask,
  sendCompleteTask,
  sendCreateTaskRun,
  sendReleaseTask,
  sendTaskComments,
  sendTaskContext,
  sendTaskDetail,
} = await import('./taskRouteOperations.js');

const pool = {} as Pool;
const ref = { projectId: 'project-1', taskKey: '42' };

describe('task route operations', () => {
  beforeEach(() => {
    addTaskCommentAndQueueMirrorsMock.mockReset();
    attachProjectTaskContextMock.mockReset();
    claimProjectTaskMock.mockReset();
    completeProjectTaskMock.mockReset();
    createProjectTaskRunMock.mockReset();
    getProjectTaskContextMock.mockReset();
    getProjectTaskDetailMock.mockReset();
    listProjectTaskCommentsMock.mockReset();
    releaseProjectTaskMock.mockReset();
  });

  it('loads task detail with bounded recent runs and delegates presentation', async () => {
    getProjectTaskDetailMock.mockResolvedValue({
      task: task({ state: 'ready' }),
      context: [contextDoc()],
      runs: [run()],
    });
    const reply = replyStub();
    const presentTask = vi.fn((task, detail) => ({ task, detail }));

    const result = await sendTaskDetail(pool, ref, reply.asReply(), presentTask);

    expect(result).toEqual({
      task: task({ state: 'ready' }),
      detail: { context: [contextDoc()], runs: [run()] },
    });
    expect(getProjectTaskDetailMock).toHaveBeenCalledWith(pool, ref, { recentRunsLimit: 5 });
    expect(presentTask).toHaveBeenCalledWith(task({ state: 'ready' }), {
      context: [contextDoc()],
      runs: [run()],
    });
    expect(reply.statusCode).toBe(200);
  });

  it('claims, releases, and completes tasks with parsed bodies', async () => {
    claimProjectTaskMock.mockResolvedValue(task({ claimedBy: 'worker-1' }));
    releaseProjectTaskMock.mockResolvedValue(task({ claimedBy: null }));
    completeProjectTaskMock.mockResolvedValue(task({ state: 'done' }));
    const reply = replyStub();
    const presentTask = vi.fn((value: CoreTask) => ({ key: value.key, state: value.state }));

    const claimed = await sendClaimTask(
      pool,
      ref,
      { worker: 'worker-1', ttlSeconds: 120, source: 'attended-cli' },
      'admin',
      reply.asReply(),
      presentTask,
    );
    const released = await sendReleaseTask(
      pool,
      ref,
      { worker: 'worker-1' },
      'admin',
      reply.asReply(),
      presentTask,
    );
    const completed = await sendCompleteTask(
      pool,
      ref,
      { output: { ok: true } },
      { name: 'worker-1', role: 'worker' },
      reply.asReply(),
      presentTask,
    );

    expect(claimed).toEqual({ key: '42', state: 'backlog' });
    expect(released).toEqual({ key: '42', state: 'backlog' });
    expect(completed).toEqual({ key: '42', state: 'done' });
    expect(claimProjectTaskMock).toHaveBeenCalledWith(
      pool,
      ref,
      'worker-1',
      120,
      'attended-cli',
      'admin',
    );
    expect(releaseProjectTaskMock).toHaveBeenCalledWith(pool, ref, 'worker-1', 'admin');
    expect(completeProjectTaskMock).toHaveBeenCalledWith(
      pool,
      ref,
      { name: 'worker-1', role: 'worker' },
      { ok: true },
    );
  });

  it('rejects invalid claim and release bodies before calling core', async () => {
    const claimReply = replyStub();
    const invalidTtlReply = replyStub();
    const releaseReply = replyStub();

    await sendClaimTask(pool, ref, {}, 'admin', claimReply.asReply());
    await sendClaimTask(
      pool,
      ref,
      { worker: 'worker-1', ttlSeconds: 0 },
      'admin',
      invalidTtlReply.asReply(),
    );
    await sendReleaseTask(pool, ref, {}, 'admin', releaseReply.asReply());

    expect(claimReply.statusCode).toBe(400);
    expect(claimReply.body).toEqual({
      error: { code: 'bad_request', message: 'worker is required' },
    });
    expect(invalidTtlReply.statusCode).toBe(400);
    expect(invalidTtlReply.body).toEqual({
      error: { code: 'bad_request', message: 'ttlSeconds must be positive' },
    });
    expect(releaseReply.statusCode).toBe(400);
    expect(releaseReply.body).toEqual({
      error: { code: 'bad_request', message: 'worker is required' },
    });
    expect(claimProjectTaskMock).not.toHaveBeenCalled();
    expect(releaseProjectTaskMock).not.toHaveBeenCalled();
  });

  it('serializes task context reads and context attachment creates', async () => {
    getProjectTaskContextMock.mockResolvedValue([contextDoc()]);
    attachProjectTaskContextMock.mockResolvedValue(contextDoc({
      name: 'brief.md',
      version: 2,
      content: 'Updated brief',
      createdBy: 'admin',
    }));
    const readReply = replyStub();
    const attachReply = replyStub();

    const context = await sendTaskContext(pool, ref, readReply.asReply());
    await sendAttachTaskContext(
      pool,
      ref,
      { name: 'brief.md', content: 'Updated brief', createdBy: 'admin' },
      attachReply.asReply(),
    );

    expect(context).toEqual({
      docs: [{
        name: 'brief.md',
        version: 1,
        content: 'Initial brief',
        createdBy: 'planner',
        createdAt: '2026-06-30T10:00:00.000Z',
      }],
    });
    expect(getProjectTaskContextMock).toHaveBeenCalledWith(pool, ref);
    expect(attachProjectTaskContextMock).toHaveBeenCalledWith(pool, ref, {
      name: 'brief.md',
      content: 'Updated brief',
      createdBy: 'admin',
    });
    expect(attachReply.statusCode).toBe(201);
    expect(attachReply.body).toEqual({
      name: 'brief.md',
      version: 2,
      content: 'Updated brief',
      createdBy: 'admin',
      createdAt: '2026-06-30T10:00:00.000Z',
    });
  });

  it('adds comments, returns duplicate markers, and serializes comment lists', async () => {
    const comment = coreComment();
    listProjectTaskCommentsMock.mockResolvedValue([comment]);
    addTaskCommentAndQueueMirrorsMock
      .mockResolvedValueOnce({ comment })
      .mockResolvedValueOnce({ comment: null });
    const listReply = replyStub();
    const createReply = replyStub();
    const duplicateReply = replyStub();
    const planners: CommentMirrorPlanner[] = [{
      provider: 'jira',
      canMirror: vi.fn().mockReturnValue(true),
    }];

    const comments = await sendTaskComments(pool, ref, listReply.asReply());
    await sendAddTaskComment(
      pool,
      ref,
      { author: 'alice', body: 'Looks good', externalId: 'jira-comment-1' },
      planners,
      createReply.asReply(),
    );
    await sendAddTaskComment(
      pool,
      ref,
      { author: 'alice', body: 'Looks good', externalId: 'jira-comment-1' },
      planners,
      duplicateReply.asReply(),
    );

    const dto = {
      id: 'comment-1',
      taskId: 'task-1',
      author: 'alice',
      body: 'Looks good',
      externalId: 'jira-comment-1',
      createdAt: '2026-06-30T11:00:00.000Z',
    };
    expect(comments).toEqual([dto]);
    expect(createReply.statusCode).toBe(201);
    expect(createReply.body).toEqual(dto);
    expect(duplicateReply.statusCode).toBe(200);
    expect(duplicateReply.body).toEqual({ duplicate: true });
    expect(addTaskCommentAndQueueMirrorsMock).toHaveBeenNthCalledWith(1, pool, {
      projectId: 'project-1',
      taskKey: '42',
      author: 'alice',
      body: 'Looks good',
      externalId: 'jira-comment-1',
      commentPlanners: planners,
    });
  });

  it('creates task runs and maps duplicate dedup results to conflict responses', async () => {
    createProjectTaskRunMock.mockResolvedValueOnce(run()).mockResolvedValueOnce(null);
    const createReply = replyStub();
    const duplicateReply = replyStub();

    await sendCreateTaskRun(
      pool,
      ref,
      {
        workflow: 'implement',
        workflowConfig: { verifyCommand: 'pnpm test' },
        agentProfile: 'coder',
      },
      createReply.asReply(),
    );
    await sendCreateTaskRun(
      pool,
      ref,
      { workflow: 'implement' },
      duplicateReply.asReply(),
    );

    expect(createProjectTaskRunMock).toHaveBeenNthCalledWith(1, pool, ref, {
      workflow: 'implement',
      workflowConfig: { verifyCommand: 'pnpm test' },
      agentProfileKey: 'coder',
    });
    expect(createReply.statusCode).toBe(201);
    expect(createReply.body).toEqual({
      id: 'run-1',
      taskId: 'task-1',
      task: { key: '42', projectId: 'project-1' },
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
      createdAt: '2026-06-30T12:00:00.000Z',
    });
    expect(duplicateReply.statusCode).toBe(409);
    expect(duplicateReply.body).toEqual({
      error: { code: 'conflict', message: 'Duplicate run (dedup)' },
    });
  });

  it('rejects invalid comment, context, completion, and run bodies before calling core', async () => {
    const commentReply = replyStub();
    const contextReply = replyStub();
    const completeReply = replyStub();
    const runReply = replyStub();

    await sendAddTaskComment(pool, ref, { author: 'alice' }, [], commentReply.asReply());
    await sendAttachTaskContext(pool, ref, { name: 'brief.md' }, contextReply.asReply());
    await sendCompleteTask(
      pool,
      ref,
      { worker: 'legacy-worker', output: { ok: true } },
      'admin',
      completeReply.asReply(),
    );
    await sendCreateTaskRun(pool, ref, {}, runReply.asReply());

    expect(commentReply.statusCode).toBe(400);
    expect(commentReply.body).toEqual({
      error: { code: 'bad_request', message: 'author and body are required' },
    });
    expect(contextReply.statusCode).toBe(400);
    expect(contextReply.body).toEqual({
      error: { code: 'bad_request', message: 'name, content, and createdBy are required' },
    });
    expect(completeReply.statusCode).toBe(400);
    expect(completeReply.body).toEqual({
      error: { code: 'bad_request', message: 'Invalid task completion body' },
    });
    expect(runReply.statusCode).toBe(400);
    expect(runReply.body).toEqual({
      error: { code: 'bad_request', message: 'workflow is required' },
    });
    expect(addTaskCommentAndQueueMirrorsMock).not.toHaveBeenCalled();
    expect(attachProjectTaskContextMock).not.toHaveBeenCalled();
    expect(completeProjectTaskMock).not.toHaveBeenCalled();
    expect(createProjectTaskRunMock).not.toHaveBeenCalled();
  });
});

function replyStub() {
  return {
    statusCode: 200,
    body: undefined as unknown,
    code(statusCode: number) {
      this.statusCode = statusCode;
      return this;
    },
    send(body?: unknown) {
      this.body = body;
      return body;
    },
    asReply() {
      return this as unknown as FastifyReply;
    },
  };
}

function task(overrides: Partial<CoreTask> = {}): CoreTask {
  return {
    id: 'task-1',
    projectId: 'project-1',
    key: '42',
    title: 'Review API contracts',
    description: 'Keep task route DTOs stable',
    state: 'backlog',
    metadata: {},
    externalProvider: null,
    externalId: null,
    externalDeletedAt: null,
    claimedBy: null,
    leaseExpiresAt: null,
    createdAt: new Date('2026-06-30T09:00:00.000Z'),
    updatedAt: new Date('2026-06-30T09:15:00.000Z'),
    ...overrides,
  };
}

function contextDoc(overrides: Partial<CoreContextDoc> = {}): CoreContextDoc {
  return {
    name: 'brief.md',
    version: 1,
    content: 'Initial brief',
    createdBy: 'planner',
    createdAt: new Date('2026-06-30T10:00:00.000Z'),
    ...overrides,
  };
}

function coreComment(overrides: Partial<CoreComment> = {}): CoreComment {
  return {
    id: 'comment-1',
    taskId: 'task-1',
    author: 'alice',
    body: 'Looks good',
    externalId: 'jira-comment-1',
    createdAt: new Date('2026-06-30T11:00:00.000Z'),
    ...overrides,
  };
}

function run(overrides: Partial<CoreRun> = {}): CoreRun {
  return {
    id: 'run-1',
    taskId: 'task-1',
    task: { key: '42', projectId: 'project-1' },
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
    createdAt: new Date('2026-06-30T12:00:00.000Z'),
    ...overrides,
  };
}
