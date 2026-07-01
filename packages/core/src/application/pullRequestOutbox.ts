import { appendEvent } from '../events.js';
import { enqueuePrOpenJob } from '../prOpenJobs.js';
import { getRunContextEvidenceSnapshot } from '../runContextEvidenceSnapshots.js';
import type {
  AdapterTaskContext,
  PullRequestPlan,
  RunHead,
} from '../adapters.js';
import type { ContextEvidence, Db, PrOpenJob } from '../types.js';

export interface PullRequestPlanner {
  provider: string;
  plan(input: {
    task: AdapterTaskContext;
    integration: { id: string; config: Record<string, unknown> };
    head: RunHead;
    evidence: ContextEvidence[];
  }): PullRequestPlan | null;
}

export async function enqueuePrOpenJobs(
  db: Db,
  input: {
    provider: string;
    projectId: string;
    taskKey: string;
    runId: string;
    head: RunHead;
    actor: string;
    plan: PullRequestPlanner['plan'];
  }
): Promise<PrOpenJob[]> {
  const taskRes = await db.query<{
    id: string;
    title: string;
    project_id: string;
  }>(
    `SELECT id, title, project_id
     FROM tasks
     WHERE project_id = $1 AND key = $2`,
    [input.projectId, input.taskKey]
  );
  if (taskRes.rows.length === 0) return [];
  const taskRow = taskRes.rows[0]!;
  const task: AdapterTaskContext = {
    taskId: taskRow.id,
    taskKey: input.taskKey,
    taskTitle: taskRow.title,
    projectId: taskRow.project_id,
  };
  const snapshot = await getRunContextEvidenceSnapshot(db, input.runId);
  const evidence = snapshot?.evidence ?? [];

  const integrations = await db.query<{
    id: string;
    config: Record<string, unknown>;
  }>(
    `SELECT id, config
     FROM project_integrations
     WHERE project_id = $1 AND provider = $2 AND enabled = true`,
    [task.projectId, input.provider]
  );

  const jobs: PrOpenJob[] = [];
  for (const integration of integrations.rows) {
    const plan = input.plan({ task, integration, head: input.head, evidence });
    if (!plan) continue;
    jobs.push(await enqueuePrOpenJob(db, {
      provider: input.provider,
      integrationId: integration.id,
      projectId: task.projectId,
      taskId: task.taskId,
      runId: input.runId,
      repository: plan.repository,
      headBranch: plan.headBranch,
      headSha: input.head.sha,
      baseBranch: plan.baseBranch,
      title: plan.title,
      body: plan.body,
    }));
  }

  if (jobs.length > 0) {
    await appendEvent(db, {
      type: 'pr.open_jobs_created',
      projectId: task.projectId,
      taskId: task.taskId,
      runId: input.runId,
      actor: input.actor,
      payload: { count: jobs.length, jobIds: jobs.map(job => job.id) },
    });
  }

  return jobs;
}
