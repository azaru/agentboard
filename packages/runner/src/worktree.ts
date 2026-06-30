import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const execFileAsync = promisify(execFile);

async function git(args: string[], cwd?: string): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd });
  return stdout.trim();
}

/**
 * Detect the default branch of the repo.
 * First tries: git symbolic-ref refs/remotes/origin/HEAD
 * Falls back to: git symbolic-ref HEAD (current branch)
 */
export async function detectDefaultBranch(repoPath: string): Promise<string> {
  try {
    const ref = await git(
      ['symbolic-ref', 'refs/remotes/origin/HEAD'],
      repoPath,
    );
    // e.g. "refs/remotes/origin/main" → "main"
    const parts = ref.split('/');
    return parts[parts.length - 1];
  } catch {
    // Fallback: current HEAD symbolic ref
    try {
      const ref = await git(['symbolic-ref', 'HEAD'], repoPath);
      const parts = ref.split('/');
      return parts[parts.length - 1];
    } catch {
      return 'main';
    }
  }
}

export interface WorktreeInfo {
  worktreeDir: string;
  branch: string;
  baseBranch: string;
  baseRef: string;
}

function renderBranchTemplate(template: string, input: { taskKey: string; runId8: string; repoKey?: string }): string {
  return template
    .replace(/\{taskKey\}/g, input.taskKey)
    .replace(/\{runId\}/g, input.runId8)
    .replace(/\{repo\}/g, input.repoKey ?? '');
}

function safePathSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'repo';
}

/**
 * Add a git worktree for a run.
 * Returns the worktree path, its branch, and the base branch it was cut from.
 */
export async function addWorktree(opts: {
  repoPath: string;
  worktreesDir: string;
  taskKey: string;
  runId: string;
  branchTemplate?: string;
  repoKey?: string;
  remote?: string;
  baseBranch?: string;
}): Promise<WorktreeInfo> {
  const { repoPath, worktreesDir, taskKey, runId } = opts;

  const runId8 = runId.replace(/-/g, '').slice(0, 8);
  const slug = `${safePathSegment(opts.repoKey ?? 'default')}-${taskKey}-${runId8}`;
  const branch = renderBranchTemplate(
    opts.branchTemplate ?? 'agentboard/{taskKey}-{runId}',
    { taskKey, runId8, repoKey: opts.repoKey },
  );
  const worktreeDir = join(worktreesDir, slug);

  // Ensure worktrees base dir exists
  mkdirSync(worktreesDir, { recursive: true });

  const remote = opts.remote ?? 'origin';
  const baseBranch = opts.baseBranch ?? await detectDefaultBranch(repoPath);
  const baseRef = opts.baseBranch ? `${remote}/${baseBranch}` : baseBranch;

  if (opts.baseBranch) {
    await execFileAsync(
      'git',
      ['fetch', remote, `+refs/heads/${baseBranch}:refs/remotes/${remote}/${baseBranch}`],
      { cwd: repoPath },
    );
  }

  await execFileAsync(
    'git',
    ['worktree', 'add', worktreeDir, '-b', branch, baseRef],
    { cwd: repoPath },
  );

  return { worktreeDir, branch, baseBranch, baseRef };
}

export interface RunnerHead {
  branch: string;
  sha: string;
  remoteUrl?: string;
  baseBranch: string;
}

export interface WorktreeChange {
  status: string;
  path: string;
}

export async function listWorktreeChanges(worktreeDir: string): Promise<WorktreeChange[]> {
  const status = await git(['status', '--porcelain', '--untracked-files=all'], worktreeDir);
  if (!status) return [];
  return status.split('\n')
    .filter(line => line.trim().length > 0)
    .map(line => {
      const rawPath = line.slice(3).trim();
      const renamedPath = rawPath.includes(' -> ') ? rawPath.split(' -> ').at(-1)! : rawPath;
      return {
        status: line.slice(0, 2),
        path: renamedPath,
      };
    });
}

/**
 * Commit the agent's worktree changes (idempotently) and push the branch.
 * Returns the pushed head, or null when the agent produced no code (no commits
 * ahead of the base branch) — in which case there is nothing to open a PR for.
 */
export async function commitAndPushBranch(opts: {
  worktreeDir: string;
  branch: string;
  baseBranch: string;
  baseRef?: string;
  remote: string;
  message: string;
  push: boolean;
}): Promise<RunnerHead | null> {
  const { worktreeDir, branch, baseBranch, remote, message, push } = opts;

  const status = await git(['status', '--porcelain'], worktreeDir);
  if (status.length > 0) {
    await git(['add', '-A'], worktreeDir);
    await git(['commit', '-m', message], worktreeDir);
  }

  const aheadCount = await git(['rev-list', '--count', `${opts.baseRef ?? baseBranch}..HEAD`], worktreeDir);
  if (aheadCount === '0') return null;

  const sha = await git(['rev-parse', 'HEAD'], worktreeDir);
  let remoteUrl: string | undefined;
  try {
    remoteUrl = await git(['remote', 'get-url', remote], worktreeDir);
  } catch {
    remoteUrl = undefined;
  }

  if (push && !(await isBranchPushed(worktreeDir, remote, branch, sha))) {
    await git(['push', '-u', remote, branch], worktreeDir);
  }

  return { branch, sha, remoteUrl, baseBranch };
}

async function isBranchPushed(
  worktreeDir: string,
  remote: string,
  branch: string,
  sha: string,
): Promise<boolean> {
  try {
    const remoteSha = await git(['rev-parse', `${remote}/${branch}`], worktreeDir);
    return remoteSha === sha;
  } catch {
    return false;
  }
}

/**
 * Remove a git worktree.
 */
export async function removeWorktree(opts: {
  repoPath: string;
  worktreeDir: string;
}): Promise<void> {
  await execFileAsync('git', ['worktree', 'remove', '--force', opts.worktreeDir], {
    cwd: opts.repoPath,
  });
}
