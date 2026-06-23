import { appendEvent } from '../events.js';
import { enqueueDocumentationPublishJob } from '../documentation.js';
import type {
  AdapterArtifact,
  ArtifactPublishPlan,
  ArtifactPublishTaskContext,
} from '../adapters.js';
import type {
  Db,
  DocumentationPublishJob,
} from '../types.js';

export async function enqueueArtifactPublishJobs(
  db: Db,
  input: {
    provider: string;
    projectId: string;
    taskKey: string;
    runId: string;
    artifacts: AdapterArtifact[];
    actor: string;
    plan: (input: {
      task: ArtifactPublishTaskContext;
      integration: { id: string; config: Record<string, unknown> };
      artifact: AdapterArtifact;
    }) => ArtifactPublishPlan | null;
  }
): Promise<DocumentationPublishJob[]> {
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
  const task: ArtifactPublishTaskContext = {
    taskId: taskRow.id,
    taskKey: input.taskKey,
    taskTitle: taskRow.title,
    projectId: taskRow.project_id,
  };

  const integrations = await db.query<{
    id: string;
    config: Record<string, unknown>;
  }>(
    `SELECT id, config
     FROM project_integrations
     WHERE project_id = $1 AND provider = $2 AND enabled = true`,
    [task.projectId, input.provider]
  );

  const jobs: DocumentationPublishJob[] = [];
  for (const integration of integrations.rows) {
    for (const artifact of input.artifacts) {
      const plan = input.plan({ task, integration, artifact });
      if (!plan) continue;
      jobs.push(await enqueueDocumentationPublishJob(db, {
        projectId: task.projectId,
        integrationId: integration.id,
        runId: input.runId,
        taskId: task.taskId,
        artifactName: artifact.name,
        artifactContent: artifact.content,
        artifactMimeType: artifact.mimeType,
        publishKey: plan.publishKey,
        title: plan.title,
        spaceKey: plan.spaceKey,
        parentId: plan.parentId ?? null,
        labels: plan.labels ?? [],
      }));
    }
  }

  if (jobs.length > 0) {
    await appendEvent(db, {
      type: 'documentation.publish_jobs_created',
      projectId: task.projectId,
      taskId: task.taskId,
      runId: input.runId,
      actor: input.actor,
      payload: { count: jobs.length, jobIds: jobs.map(job => job.id) },
    });
  }

  return jobs;
}
