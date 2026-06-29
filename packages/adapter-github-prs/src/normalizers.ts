interface GitHubUser {
  login?: string;
}

interface GitHubRepository {
  full_name?: string;
}

interface GitHubPullRequest {
  number?: number;
  title?: string;
  body?: string | null;
  html_url?: string;
  merged?: boolean;
  user?: GitHubUser;
  head?: { ref?: string };
}

interface GitHubIssue {
  number?: number;
  title?: string;
  pull_request?: unknown;
}

interface GitHubComment {
  id?: number | string;
  body?: string;
  user?: GitHubUser;
}

export interface GitHubWebhookBody {
  action?: string;
  repository?: GitHubRepository;
  pull_request?: GitHubPullRequest;
  issue?: GitHubIssue;
  comment?: GitHubComment;
}

export interface AgentBranch {
  taskKey: string;
  runIdPrefix: string;
}

export interface NormalizedGitHubPullRequestEvent {
  kind: 'mapped' | 'unmapped' | 'unsupported';
  webhookEvent: string;
  action?: string;
  number?: number;
  status?: string;
  logicalState?: string;
  externalId?: string;
  title?: string;
  description?: string;
  url?: string;
  agentBranch?: AgentBranch | null;
  agentBranchRef?: string;
}

export interface NormalizedGitHubCommentEvent {
  kind: 'comment' | 'echo' | 'ignored';
  reason?: 'not_comment_event' | 'no_pr_number' | 'echo_marker';
  externalId?: string;
  author?: string;
  body?: string;
  externalCommentId?: string;
}

// agentboard/<taskKey>-<runId8>: taskKey may contain '-' (e.g. SOFT-12); runId8 is
// 8 hex chars. Greedy taskKey then the trailing 8-hex run id.
const AGENTBOARD_BRANCH_RE = /^agentboard\/(?<taskKey>.+)-(?<run>[0-9a-f]{8})$/;

export function taskKeyFromAgentBranch(ref: string | undefined): string | null {
  return parseAgentBranch(ref)?.taskKey ?? null;
}

export function parseAgentBranch(ref: string | undefined): AgentBranch | null {
  if (!ref) return null;
  const match = AGENTBOARD_BRANCH_RE.exec(ref);
  if (!match?.groups?.['taskKey'] || !match.groups['run']) return null;
  return {
    taskKey: match.groups['taskKey'],
    runIdPrefix: match.groups['run'],
  };
}

export function githubPrExternalId(repository: string, number: number): string {
  return `${repository}#${number}`;
}

export function prStatus(eventName: string, action: string, pr?: GitHubPullRequest): string | null {
  if (eventName === 'pull_request') {
    if (action === 'closed') return pr?.merged ? 'merged' : 'closed';
    if (action === 'opened' || action === 'reopened' || action === 'ready_for_review') return action;
  }
  return null;
}

export function normalizeGitHubPullRequestEvent(
  body: GitHubWebhookBody,
  repository: string,
  webhookEvent: string,
  stateMap: Record<string, string>,
): NormalizedGitHubPullRequestEvent {
  const pr = body.pull_request;
  const number = pr?.number;
  const status = prStatus(webhookEvent, body.action ?? '', pr);
  if (!number || !status) {
    return {
      kind: 'unsupported',
      webhookEvent,
      action: body.action,
    };
  }

  const logicalState = stateMap[status];
  const title = pr?.title ? `PR #${number}: ${pr.title}` : `PR #${number}`;
  const description = [pr?.body ?? '', pr?.html_url ?? ''].filter(Boolean).join('\n\n');
  return {
    kind: logicalState ? 'mapped' : 'unmapped',
    webhookEvent,
    action: body.action,
    number,
    status,
    logicalState,
    externalId: githubPrExternalId(repository, number),
    title,
    description,
    url: pr?.html_url,
    agentBranch: parseAgentBranch(pr?.head?.ref),
    agentBranchRef: pr?.head?.ref,
  };
}

export function normalizeGitHubCommentEvent(
  body: GitHubWebhookBody,
  repository: string,
  webhookEvent: string,
): NormalizedGitHubCommentEvent {
  const isIssueCommentOnPr = webhookEvent === 'issue_comment' && body.action === 'created' && body.issue?.pull_request;
  const isReviewComment = webhookEvent === 'pull_request_review_comment' && body.action === 'created';
  if (!isIssueCommentOnPr && !isReviewComment) {
    return { kind: 'ignored', reason: 'not_comment_event' };
  }

  const number = isIssueCommentOnPr ? body.issue?.number : body.pull_request?.number;
  if (!number) return { kind: 'ignored', reason: 'no_pr_number' };

  const commentText = body.comment?.body ?? '';
  if (commentText.startsWith('[agentboard]')) {
    return { kind: 'echo', reason: 'echo_marker' };
  }

  return {
    kind: 'comment',
    externalId: githubPrExternalId(repository, number),
    author: body.comment?.user?.login ?? 'unknown',
    body: commentText,
    externalCommentId: body.comment?.id != null ? String(body.comment.id) : undefined,
  };
}
