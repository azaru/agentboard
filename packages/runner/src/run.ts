import { spawn } from 'node:child_process';
import {
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import { join, basename } from 'node:path';

import type { ApiClient, PendingRun } from './api.js';
import type { RunnerConfig, WorkflowConfig } from './config.js';
import { addWorktree, removeWorktree } from './worktree.js';

const LEASE_TTL = 7200;
const TAIL_LINES = 50;

function tailLines(text: string): string {
  const lines = text.split('\n');
  if (lines.length <= TAIL_LINES) return text;
  return lines.slice(-TAIL_LINES).join('\n');
}

function collectArtifacts(worktreeDir: string): Array<{ name: string; content: string; mimeType?: string }> {
  const artifactsDir = join(worktreeDir, '.agentboard', 'artifacts');
  if (!existsSync(artifactsDir)) return [];
  const artifacts: Array<{ name: string; content: string; mimeType?: string }> = [];
  for (const entry of readdirSync(artifactsDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const name = basename(entry.name);
    artifacts.push({
      name,
      content: readFileSync(join(artifactsDir, entry.name), 'utf8'),
      mimeType: name.endsWith('.md') ? 'text/markdown' : 'text/plain',
    });
  }
  return artifacts;
}

async function cleanupWorktree(config: RunnerConfig, worktreeDir: string): Promise<void> {
  try {
    await removeWorktree({ repoPath: config.repo, worktreeDir });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[runner] Failed to remove worktree ${worktreeDir}: ${msg}`);
  }
}

async function releaseRunTask(
  api: ApiClient,
  input: { projectId: string; taskKey: string; worker: string },
): Promise<void> {
  await api.releaseProjectTask(input.projectId, input.taskKey, input.worker);
}

export async function executeRun(
  api: ApiClient,
  config: RunnerConfig,
  run: PendingRun,
): Promise<void> {
  const taskKey = run.task.key;
  let projectId = run.task.projectId;
  const runId = run.id;
  const workflowCfg: WorkflowConfig = config.workflows[run.workflow];
  if (!projectId) {
    await api.finishRun(runId, {
      worker: config.worker,
      status: 'failed',
      error: 'run task is missing projectId',
    });
    return;
  }

  // Prepare git worktree
  let worktreeDir: string;
  try {
    worktreeDir = await addWorktree({
      repoPath: config.repo,
      worktreesDir: config.worktrees,
      taskKey,
      runId,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    await api.finishRun(runId, { worker: config.worker, status: 'failed', error: `worktree setup failed: ${msg}` });
    await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
    return;
  }

  // Fetch context and write to worktree
  const contextDir = join(worktreeDir, '.agentboard', 'context');
  mkdirSync(contextDir, { recursive: true });

  let contextMdPath: string;
  let workflowConfigForEnv: unknown = run.workflowConfig ?? {};
  let agentProfileForEnv: unknown = run.agentProfileSnapshot ?? {};
  try {
    const workItem = await api.getWorkItem(runId);
    const task = workItem.task;
    if (!task.projectId) {
      throw new Error('work item task is missing projectId');
    }
    projectId = task.projectId;
    const ctx = { docs: workItem.contextDocs };
    const comments = workItem.comments;
    workflowConfigForEnv = workItem.workflowConfig ?? workItem.run.workflowConfig ?? {};
    agentProfileForEnv = workItem.agentProfileSnapshot ?? workItem.run.agentProfileSnapshot ?? {};
    // Write each doc as its own file — use basename to prevent path traversal
    for (const doc of ctx.docs) {
      writeFileSync(join(contextDir, basename(doc.name)), doc.content, 'utf8');
    }
    // Write context.md — task title, description, then all docs (per runner.md step 5)
    const contextMdLines: string[] = [
      `# ${task.title}`,
      '',
      task.description,
      '',
      '## Current workflow run',
      '',
      `Run: ${runId}`,
      `Workflow: ${run.workflow}`,
      `Workflow config: ${JSON.stringify(workflowConfigForEnv)}`,
      `Agent profile: ${JSON.stringify(agentProfileForEnv)}`,
      '',
      '## Conversation',
      '',
      comments.length === 0
        ? 'No comments yet.'
        : comments.map((comment) => {
          const external = comment.externalId ? ` external:${comment.externalId}` : '';
          return `- ${comment.createdAt} ${comment.author}${external}: ${comment.body}`;
        }).join('\n'),
      '',
      '## Previous runs',
      '',
      workItem.previousRuns.length === 0
        ? 'No previous runs.'
        : workItem.previousRuns.map((taskRun) => (
          `- ${taskRun.createdAt} ${taskRun.workflow} ${taskRun.status} worker:${taskRun.worker ?? ''}` +
          (taskRun.error ? ` error:${taskRun.error}` : '')
        )).join('\n'),
      '',
      '## Context docs',
      '',
      ...ctx.docs.map((d) => `## ${d.name}\n\n${d.content}`),
      '',
      '## Context evidence',
      '',
      (workItem.contextEvidence ?? []).length === 0
        ? 'No gathered context evidence.'
        : (workItem.contextEvidence ?? []).map((item) => {
          const details = [
            `Source: ${item.sourceKey}`,
            `Provider: ${item.provider}`,
            `Kind: ${item.kind}`,
            item.url ? `URL: ${item.url}` : undefined,
            item.score !== undefined ? `Score: ${item.score}` : undefined,
            item.metadata ? `Metadata: ${JSON.stringify(item.metadata)}` : undefined,
          ].filter(Boolean).join('\n');
          return `### ${item.title}\n\n${details}\n\n${item.content}`;
        }).join('\n\n'),
    ];
    const contextMdContent = contextMdLines.join('\n\n');
    contextMdPath = join(worktreeDir, '.agentboard', 'context.md');
    writeFileSync(contextMdPath, contextMdContent, 'utf8');
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    await api.finishRun(runId, {
      worker: config.worker,
      status: 'failed',
      error: `context fetch failed: ${msg}`,
    });
    await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
    return;
  }

  // Build env vars for child process
  const childEnv: Record<string, string> = {
    ...process.env as Record<string, string>,
    AGENTBOARD_URL: config.url,
    AGENTBOARD_TOKEN: config.token,
    AGENTBOARD_WORKER: config.worker,
    AGENTBOARD_TASK: taskKey,
    AGENTBOARD_RUN: runId,
    AGENTBOARD_CONTEXT_FILE: contextMdPath,
    AGENTBOARD_WORKFLOW_CONFIG: JSON.stringify(workflowConfigForEnv),
    AGENTBOARD_AGENT_PROFILE: JSON.stringify(agentProfileForEnv),
  };

  // Spawn workflow command via sh -c
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];

  const exitCode = await new Promise<number>((resolve) => {
    const child = spawn('sh', ['-c', workflowCfg.command], {
      cwd: worktreeDir,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

    child.on('close', (code: number | null) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });

  const stdoutFull = Buffer.concat(stdoutChunks).toString('utf8');
  const stderrFull = Buffer.concat(stderrChunks).toString('utf8');

  const stdoutTail = tailLines(stdoutFull);
  const stderrTail = tailLines(stderrFull);
  const artifacts = collectArtifacts(worktreeDir);

  // Check for waiting-on-human file
  const waitingFile = join(worktreeDir, '.agentboard', 'waiting-on-human');
  const isWaiting = existsSync(waitingFile);

  if (isWaiting) {
    let question: string;
    try {
      question = readFileSync(waitingFile, 'utf8').trim();
    } catch {
      question = '';
    }

    await api.finishRun(runId, {
      worker: config.worker,
      status: 'waiting_on_human',
      comments: question ? [{ body: question }] : [],
      artifacts,
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
      },
    });
    await cleanupWorktree(config, worktreeDir);
    // waiting_on_human releases lease server-side; skip explicit release
    return;
  }

  if (exitCode === 0) {
    await api.finishRun(runId, {
      worker: config.worker,
      status: 'succeeded',
      artifacts,
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
      },
    });
    await cleanupWorktree(config, worktreeDir);
    // Agent itself may have called done/move; release is best-effort
    await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
  } else {
    await api.finishRun(runId, {
      worker: config.worker,
      status: 'failed',
      error: `exit code ${exitCode}`,
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
      },
    });
    await releaseRunTask(api, { projectId, taskKey, worker: config.worker });
  }
}
