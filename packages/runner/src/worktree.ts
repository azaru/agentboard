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

/**
 * Add a git worktree for a run.
 * Returns the path to the created worktree.
 */
export async function addWorktree(opts: {
  repoPath: string;
  worktreesDir: string;
  taskKey: string;
  runId: string;
}): Promise<string> {
  const { repoPath, worktreesDir, taskKey, runId } = opts;

  const runId8 = runId.replace(/-/g, '').slice(0, 8);
  const slug = `${taskKey}-${runId8}`;
  const branch = `agentboard/${slug}`;
  const worktreeDir = join(worktreesDir, slug);

  // Ensure worktrees base dir exists
  mkdirSync(worktreesDir, { recursive: true });

  const defaultBranch = await detectDefaultBranch(repoPath);

  await execFileAsync(
    'git',
    ['worktree', 'add', worktreeDir, '-b', branch, defaultBranch],
    { cwd: repoPath },
  );

  return worktreeDir;
}

/**
 * Remove a git worktree (best-effort cleanup).
 */
export async function removeWorktree(opts: {
  repoPath: string;
  worktreeDir: string;
}): Promise<void> {
  try {
    await execFileAsync('git', ['worktree', 'remove', '--force', opts.worktreeDir], {
      cwd: opts.repoPath,
    });
  } catch {
    // Best-effort; ignore errors
  }
}
