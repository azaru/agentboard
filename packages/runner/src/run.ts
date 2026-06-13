import { spawn } from 'node:child_process';
import {
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
} from 'node:fs';
import { join, basename } from 'node:path';

import type { ApiClient, PendingRun } from './api.js';
import type { RunnerConfig, WorkflowConfig } from './config.js';
import { addWorktree } from './worktree.js';

const LEASE_TTL = 7200;
const TAIL_LINES = 50;

function tailLines(text: string): string {
  const lines = text.split('\n');
  if (lines.length <= TAIL_LINES) return text;
  return lines.slice(-TAIL_LINES).join('\n');
}

export async function executeRun(
  api: ApiClient,
  config: RunnerConfig,
  run: PendingRun,
): Promise<void> {
  const taskKey = run.task.key;
  const runId = run.id;
  const workflowCfg: WorkflowConfig = config.workflows[run.workflow];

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
    await api.finishRun(runId, { status: 'failed', error: `worktree setup failed: ${msg}` });
    await api.releaseTask(taskKey, config.worker);
    return;
  }

  // Fetch context and write to worktree
  const contextDir = join(worktreeDir, '.agentboard', 'context');
  mkdirSync(contextDir, { recursive: true });

  let contextMdPath: string;
  try {
    const [task, ctx] = await Promise.all([
      api.getTask(taskKey),
      api.getContext(taskKey),
    ]);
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
      ...ctx.docs.map((d) => `## ${d.name}\n\n${d.content}`),
    ];
    const contextMdContent = contextMdLines.join('\n\n');
    contextMdPath = join(worktreeDir, '.agentboard', 'context.md');
    writeFileSync(contextMdPath, contextMdContent, 'utf8');
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    await api.finishRun(runId, {
      status: 'failed',
      error: `context fetch failed: ${msg}`,
    });
    await api.releaseTask(taskKey, config.worker);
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
    AGENTBOARD_WORKFLOW_CONFIG: JSON.stringify(run.workflowConfig ?? {}),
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

    // Post question as a comment
    if (question) {
      try {
        await api.addComment(taskKey, config.worker, question);
      } catch {
        // best-effort
      }
    }

    await api.finishRun(runId, {
      status: 'waiting_on_human',
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
      },
    });
    // waiting_on_human releases lease server-side; skip explicit release
    return;
  }

  if (exitCode === 0) {
    await api.finishRun(runId, {
      status: 'succeeded',
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
      },
    });
    // Agent itself may have called done/move; release is best-effort
    await api.releaseTask(taskKey, config.worker);
  } else {
    await api.finishRun(runId, {
      status: 'failed',
      error: `exit code ${exitCode}`,
      output: {
        exit_code: exitCode,
        stdout_tail: stdoutTail,
        stderr_tail: stderrTail,
      },
    });
    await api.releaseTask(taskKey, config.worker);
  }
}
