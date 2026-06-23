import crypto from 'node:crypto';
import type {
  CapabilityAdapter,
  Task,
  WebhookRequest,
  WebhookResponse,
  WebhookRuntime,
} from '@agentboard/core';
import {
  readStateMap,
  ValidationError,
} from '@agentboard/core';
import { createGitHubIssueComment, getGitHubRepository } from './client.js';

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

interface GitHubWebhookBody {
  action?: string;
  repository?: GitHubRepository;
  pull_request?: GitHubPullRequest;
  issue?: GitHubIssue;
  comment?: GitHubComment;
}

interface ResolvedGitHubPrProject {
  integrationId: string;
  projectId: string;
  projectSlug: string;
  initialState: string;
  stateMap: Record<string, string>;
  repository: {
    fullName: string;
    title?: string;
    url?: string;
    description?: string;
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

interface GitHubRepositoryConfig {
  fullName: string;
  title?: string;
  url?: string;
  description?: string;
  stateMap: Record<string, string>;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function repositoryConfigs(config: Record<string, unknown>): GitHubRepositoryConfig[] {
  const repositories = Array.isArray(config['repositories'])
    ? config['repositories']
    : [];
  const parsed: GitHubRepositoryConfig[] = [];
  for (const item of repositories) {
    const repoConfig = asRecord(item);
    const fullName = optionalString(repoConfig['repository']) ?? optionalString(repoConfig['fullName']);
    if (!fullName) continue;
    parsed.push({
      fullName,
      title: optionalString(repoConfig['title']),
      url: optionalString(repoConfig['url']),
      description: optionalString(repoConfig['description']),
      stateMap: readStateMap({ stateMap: repoConfig['stateMap'] ?? config['stateMap'] }),
    });
  }

  const singleRepository = optionalString(config['repository']);
  if (singleRepository) {
    parsed.push({
      fullName: singleRepository,
      title: optionalString(config['title']),
      url: optionalString(config['url']),
      description: optionalString(config['description']),
      stateMap: readStateMap(config),
    });
  }

  return parsed;
}

export function computeSignature(secret: string, payload: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(payload).digest('hex')}`;
}

function signatureMatches(secret: string, payload: string, provided: string): boolean {
  const expected = computeSignature(secret, payload);
  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);
  return expectedBuffer.length === providedBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, providedBuffer);
}

function payloadForSignature(body: unknown): string {
  return JSON.stringify(body ?? {});
}

function externalId(repository: string, number: number): string {
  return `${repository}#${number}`;
}

function prStatus(eventName: string, action: string, pr?: GitHubPullRequest): string | null {
  if (eventName === 'pull_request') {
    if (action === 'closed') return pr?.merged ? 'merged' : 'closed';
    if (action === 'opened' || action === 'reopened' || action === 'ready_for_review') return action;
  }
  return null;
}

async function resolveProject(runtime: WebhookRuntime, repository: string): Promise<ResolvedGitHubPrProject | null> {
  const integrations = await runtime.integrations.listEnabledByProvider('github_prs');
  for (const integration of integrations) {
    const config = asRecord(integration.config);
    const repositoryConfig = repositoryConfigs(config).find((candidate) => candidate.fullName === repository);
    if (!repositoryConfig) continue;
    return {
      integrationId: integration.id,
      projectId: integration.project.id,
      projectSlug: integration.project.slug,
      initialState: integration.project.config.initialState,
      stateMap: repositoryConfig.stateMap,
      repository: {
        fullName: repositoryConfig.fullName,
        title: repositoryConfig.title,
        url: repositoryConfig.url,
        description: repositoryConfig.description,
      },
    };
  }
  return null;
}

function credentialString(credentials: Record<string, unknown> | null | undefined, key: string): string | undefined {
  const value = credentials?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export async function discoverGitHubPrsConfig(
  config: Record<string, unknown>,
  credentials: Record<string, unknown> | null | undefined
): Promise<Record<string, unknown>> {
  const token = credentialString(credentials, 'token');
  const rawRepositories = Array.isArray(config['repositories'])
    ? config['repositories']
    : optionalString(config['repository'])
      ? [{ repository: optionalString(config['repository']), stateMap: config['stateMap'] }]
      : [];
  if (rawRepositories.length === 0) {
    throw new ValidationError(
      'github_prs discovery requires at least one repository',
      ['github_prs discovery requires at least one repository']
    );
  }

  const repositories = [];
  for (const rawRepo of rawRepositories) {
    const repoConfig = asRecord(rawRepo);
    const repository = optionalString(repoConfig['repository']) ?? optionalString(repoConfig['fullName']);
    if (!repository) {
      throw new ValidationError(
        'github_prs repository entries require repository',
        ['github_prs repository entries require repository']
      );
    }
    const repo = await getGitHubRepository(repository, token);
    repositories.push({
      ...repoConfig,
      repository,
      title: optionalString(repoConfig['title']) ?? repo.name ?? repository,
      url: optionalString(repoConfig['url']) ?? repo.htmlUrl,
      description: optionalString(repoConfig['description']) ?? repo.description,
      defaultBranch: repo.defaultBranch,
      private: repo.private,
      stateMap: readStateMap({ stateMap: repoConfig['stateMap'] ?? config['stateMap'] }),
    });
  }

  return {
    ...config,
    repositories,
  };
}

function tokenFromRef(credentialsRef: string | null): string | undefined {
  if (credentialsRef) {
    const key = credentialsRef.startsWith('env:') ? credentialsRef.slice(4) : credentialsRef;
    const value = process.env[key];
    if (value) return value;
  }
  return undefined;
}

export async function mirrorComment(
  task: Task,
  author: string,
  body: string,
  credentials?: Record<string, unknown> | null,
  credentialsRef?: string | null
): Promise<void> {
  if (task.externalProvider !== 'github_prs' || !task.externalId) return;
  const match = /^(?<owner>[^/]+)\/(?<repo>[^#]+)#(?<number>\d+)$/.exec(task.externalId);
  if (!match?.groups) return;

  const token = credentialString(credentials, 'token') ?? tokenFromRef(credentialsRef ?? null);
  if (!token) return;

  const { owner, repo, number } = match.groups;
  await createGitHubIssueComment({
    owner,
    repo,
    number,
    token,
    body: `[agentboard] ${author}: ${body}`,
  });
}

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export async function handleGitHubPrsWebhook(input: {
  request: WebhookRequest;
  runtime: WebhookRuntime;
}): Promise<WebhookResponse> {
  const { runtime } = input;
  const signature = firstHeaderValue(input.request.headers['x-hub-signature-256']);
  const body = input.request.body as GitHubWebhookBody;
  const payload = payloadForSignature(body);

  const deliveryId = firstHeaderValue(input.request.headers['x-github-delivery']);
  if (!deliveryId) {
    return { status: 400, body: { ok: false, error: 'missing_delivery_id' } };
  }

  const eventName = firstHeaderValue(input.request.headers['x-github-event']);
  const webhookEvent = eventName ?? 'unknown';
  const repository = body.repository?.full_name;
  if (!repository) {
    return { body: { ok: true, action: 'ignored', reason: 'no_repository' } };
  }

  const responsePayload = await runtime.transaction(async (txRuntime) => {
    const project = await resolveProject(txRuntime, repository);
    if (!project) {
      return { ok: true, action: 'ignored', reason: 'no_project' };
    }

    const credentials = await txRuntime.credentials.get(project.integrationId);
    const secret = credentialString(credentials, 'webhookSecret');
    if (!secret || typeof signature !== 'string' || !signatureMatches(secret, payload, signature)) {
      return { ok: false, invalidSignature: true };
    }

    const inserted = await txRuntime.deliveries.record('github_prs', deliveryId);
    if (!inserted) {
      return { ok: true, duplicate: true } as Record<string, unknown>;
    }
    const scope = {
      projectId: project.projectId,
      projectSlug: project.projectSlug,
      initialState: project.initialState,
    };

    if (webhookEvent === 'pull_request') {
      const pr = body.pull_request;
      const number = pr?.number;
      const status = prStatus(webhookEvent, body.action ?? '', pr);
      if (!number || !status) {
        await txRuntime.workItems.recordEvent({
          scope: project,
          actor: 'github-prs-adapter',
          payload: { deliveryId, webhookEvent, action: body.action, reason: 'unsupported_action' },
        });
        return { ok: true, action: 'webhook.received' };
      }

      const logicalState = project.stateMap[status];
      const id = externalId(repository, number);
      const title = pr?.title ? `PR #${number}: ${pr.title}` : `PR #${number}`;
      const description = [pr?.body ?? '', pr?.html_url ?? ''].filter(Boolean).join('\n\n');

      if (!logicalState) {
        const upserted = await txRuntime.workItems.upsert({
          provider: 'github_prs',
          externalId: id,
          scope,
          title,
          description,
          actor: 'github-prs-adapter',
        });
        if (upserted.action === 'created') {
          return { ok: true, action: 'task_created', key: upserted.task.key, state: upserted.task.state };
        }
        await txRuntime.workItems.recordEvent({
          scope,
          taskId: upserted.task.id,
          actor: 'github-prs-adapter',
          payload: { deliveryId, webhookEvent, status, reason: 'unmapped_status' },
        });
        return { ok: true, action: 'webhook.received' };
      }

      const synced = await txRuntime.workItems.move({
        provider: 'github_prs',
        externalId: id,
        scope,
        title,
        description,
        to: logicalState,
        createState: logicalState,
        actor: 'github-prs-adapter',
      });
      const action = synced.action === 'created'
        ? 'task_created'
        : synced.action === 'moved'
        ? 'task_moved'
        : 'task_unchanged';
      return { ok: true, action, key: synced.task.key, state: logicalState };
    }

    const isIssueCommentOnPr = webhookEvent === 'issue_comment' && body.action === 'created' && body.issue?.pull_request;
    const isReviewComment = webhookEvent === 'pull_request_review_comment' && body.action === 'created';
    if (isIssueCommentOnPr || isReviewComment) {
      const number = isIssueCommentOnPr ? body.issue?.number : body.pull_request?.number;
      if (!number) return { ok: true, action: 'ignored', reason: 'no_pr_number' };
      const commentText = body.comment?.body ?? '';
      if (commentText.startsWith('[agentboard]')) {
        return { ok: true, action: 'skipped', reason: 'echo_marker' };
      }

      const comment = await txRuntime.comments.addExternal({
        provider: 'github_prs',
        externalId: externalId(repository, number),
        scope,
        author: body.comment?.user?.login ?? 'unknown',
        body: commentText,
        externalCommentId: body.comment?.id != null ? String(body.comment.id) : undefined,
      });
      if (comment.action === 'task_not_found') {
        return { ok: true, action: 'ignored', reason: 'task_not_found' };
      }
      return { ok: true, action: comment.action === 'added' ? 'comment_added' : 'comment_deduplicated' };
    }

    await txRuntime.workItems.recordEvent({
      scope: project,
      actor: 'github-prs-adapter',
      payload: { deliveryId, webhookEvent, action: body.action },
    });
    return { ok: true, action: 'webhook.received' };
  });

  if (responsePayload['invalidSignature'] === true) {
    return { status: 401, body: { ok: false, error: 'invalid_signature' } };
  }

  return { body: responsePayload };
}

export const githubPrsAdapter: CapabilityAdapter = {
  provider: 'github_prs',
  displayName: 'GitHub PRs',
  kind: 'source_control',
  supportsProjectIntegration: true,
  capabilities: {
    discover: {
      discoverConfig: ({ config, credentials }) => discoverGitHubPrsConfig(config, credentials),
    },
    webhooks: {
      method: 'POST',
      path: '/v1/webhooks/github/prs',
      handle: handleGitHubPrsWebhook,
    },
    workItems: {
      externalProvider: 'github_prs',
    },
    comments: {
      canMirror: ({ task, author }) =>
        task?.externalProvider === 'github_prs' && author !== 'github-prs-adapter',
      selectIntegration: ({ task, integrations }) => {
        if (!task.externalId) return;
        const match = /^(?<repository>[^#]+)#(?<number>\d+)$/.exec(task.externalId);
        const repository = match?.groups?.['repository'];
        if (!repository) return null;
        return integrations.find(candidate => candidate.config['repository'] === repository) ?? null;
      },
      mirror: async ({ task, author, body, credentials, credentialsRef }) => {
        await mirrorComment(task, author, body, credentials, credentialsRef);
      },
    },
  },
};
