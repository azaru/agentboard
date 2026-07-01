import type {
  AdapterTaskContext,
  ContextEvidence,
  PullRequestPlan,
  RunHead,
} from '@agentboard/core';
import { renderGitHubPullRequestBody } from './renderers.js';

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

// Parse `owner/repo` from a git remote URL (https or ssh form, with or without .git).
export function parseRepositoryFromRemote(remoteUrl: string | undefined): string | null {
  if (!remoteUrl) return null;
  const trimmed = remoteUrl.trim().replace(/\.git$/, '');
  const sshMatch = /^git@[^:]+:(?<slug>[^/]+\/[^/]+)$/.exec(trimmed);
  if (sshMatch?.groups) return sshMatch.groups['slug']!;
  const httpsMatch = /^https?:\/\/[^/]+\/(?<slug>[^/]+\/[^/]+)$/.exec(trimmed);
  if (httpsMatch?.groups) return httpsMatch.groups['slug']!;
  return null;
}

// Resolve the configured repository (and its base branch) that matches a pushed
// remote. Returns null when no configured repository matches.
function resolveRepositoryForRemote(
  config: Record<string, unknown>,
  remoteUrl: string | undefined
): { fullName: string; baseBranch: string } | null {
  const repository = parseRepositoryFromRemote(remoteUrl);
  if (!repository) return null;

  const singleRepository = optionalString(config['repository']);
  if (singleRepository === repository) {
    return {
      fullName: singleRepository,
      baseBranch:
        optionalString(config['baseBranch']) ??
        optionalString(config['defaultBranch']) ??
        'main',
    };
  }

  return null;
}

export function planGitHubPullRequest(input: {
  task: AdapterTaskContext;
  integration: { id: string; config: Record<string, unknown> };
  head: RunHead;
  evidence?: ContextEvidence[];
}): PullRequestPlan | null {
  const resolved = resolveRepositoryForRemote(input.integration.config, input.head.remoteUrl);
  if (!resolved) return null;

  return {
    repository: resolved.fullName,
    baseBranch: input.head.baseBranch ?? resolved.baseBranch,
    headBranch: input.head.branch,
    title: `${input.task.taskKey}: ${input.task.taskTitle}`,
    body: renderGitHubPullRequestBody({
      taskKey: input.task.taskKey,
      headBranch: input.head.branch,
      headSha: input.head.sha,
      config: input.integration.config,
      evidence: input.evidence,
    }),
  };
}
