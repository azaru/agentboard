import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { CapabilityAdapter, Db, Task } from '@agentboard/core';
import {
  addComment,
  appendEvent,
  createTask,
  getProjectIntegrationCredentials,
  getTaskByExternal,
  listEnabledProjectIntegrationsByProvider,
  moveTask,
  readStateMap,
  ValidationError,
  withTransaction,
} from '@agentboard/core';
import type pg from 'pg';

interface PluginOptions {
  pool: pg.Pool;
}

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
  boardId: string;
  boardName: string;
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

  const legacyRepository = optionalString(config['repository']);
  if (legacyRepository) {
    parsed.push({
      fullName: legacyRepository,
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

async function resolveProject(tx: Db, repository: string): Promise<ResolvedGitHubPrProject | null> {
  const integrations = await listEnabledProjectIntegrationsByProvider(tx, 'github_prs');
  for (const integration of integrations) {
    const config = asRecord(integration.config);
    const repositoryConfig = repositoryConfigs(config).find((candidate) => candidate.fullName === repository);
    if (!repositoryConfig) continue;
    return {
      integrationId: integration.id,
      boardId: integration.board.id,
      boardName: integration.board.name,
      initialState: integration.board.config.initialState,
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

async function fetchJson(url: string, init: RequestInit, label: string): Promise<unknown> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new ValidationError(
      `${label} discovery failed with HTTP ${response.status}`,
      [`${label} discovery failed with HTTP ${response.status}`]
    );
  }
  return response.json();
}

export async function discoverGitHubPrsConfig(
  config: Record<string, unknown>,
  credentials: Record<string, unknown> | null | undefined
): Promise<Record<string, unknown>> {
  const token = credentialString(credentials, 'token');
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agentboard',
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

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
    const repo = asRecord(await fetchJson(
      `https://api.github.com/repos/${repository}`,
      { headers },
      `github repository ${repository}`
    ));
    repositories.push({
      ...repoConfig,
      repository,
      title: optionalString(repoConfig['title']) ?? optionalString(repo['name']) ?? repository,
      url: optionalString(repoConfig['url']) ?? optionalString(repo['html_url']),
      description: optionalString(repoConfig['description']) ?? optionalString(repo['description']),
      defaultBranch: optionalString(repo['default_branch']),
      private: typeof repo['private'] === 'boolean' ? repo['private'] : undefined,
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
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/issues/${number}/comments`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'agentboard',
    },
    body: JSON.stringify({ body: `[agentboard] ${author}: ${body}` }),
  });

  if (!res.ok) {
    throw new Error(`GitHub comment mirror failed: ${res.status}`);
  }
}

export default async function githubPrsAdapterPlugin(
  app: FastifyInstance,
  opts: PluginOptions
): Promise<void> {
  const { pool } = opts;

  app.post('/v1/webhooks/github/prs', async (request, reply) => {
    const signatureHeader = request.headers['x-hub-signature-256'];
    const signature = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
    const body = request.body as GitHubWebhookBody;
    const payload = payloadForSignature(body);

    const deliveryHeader = request.headers['x-github-delivery'];
    const deliveryId = Array.isArray(deliveryHeader) ? deliveryHeader[0] : deliveryHeader;
    if (!deliveryId) {
      return reply.code(400).send({ ok: false, error: 'missing_delivery_id' });
    }

    const eventHeader = request.headers['x-github-event'];
    const eventName = Array.isArray(eventHeader) ? eventHeader[0] : eventHeader;
    const webhookEvent = eventName ?? 'unknown';
    const repository = body.repository?.full_name;
    if (!repository) {
      return reply.send({ ok: true, action: 'ignored', reason: 'no_repository' });
    }

    const responsePayload = await withTransaction(pool, async (tx) => {
      const project = await resolveProject(tx as Db, repository);
      if (!project) {
        return { ok: true, action: 'ignored', reason: 'no_project' };
      }

      const credentials = await getProjectIntegrationCredentials(tx as Db, project.integrationId);
      const secret = credentialString(credentials, 'webhookSecret');
      if (!secret || typeof signature !== 'string' || !signatureMatches(secret, payload, signature)) {
        return { ok: false, invalidSignature: true };
      }

      const inserted = await tx.query(
        `INSERT INTO processed_webhooks (provider, delivery_id) VALUES ('github_prs', $1)
         ON CONFLICT (provider, delivery_id) DO NOTHING`,
        [deliveryId]
      );

      if (inserted.rowCount === 0) {
        return { ok: true, duplicate: true } as Record<string, unknown>;
      }

      if (webhookEvent === 'pull_request') {
        const pr = body.pull_request;
        const number = pr?.number;
        const status = prStatus(webhookEvent, body.action ?? '', pr);
        if (!number || !status) {
          await appendEvent(tx as Db, {
            type: 'webhook.received',
            boardId: project.boardId,
            actor: 'github-prs-adapter',
            payload: { deliveryId, webhookEvent, action: body.action, reason: 'unsupported_action' },
          });
          return { ok: true, action: 'webhook.received' };
        }

        const logicalState = project.stateMap[status];
        const id = externalId(repository, number);
        const title = pr?.title ? `PR #${number}: ${pr.title}` : `PR #${number}`;
        const description = [pr?.body ?? '', pr?.html_url ?? ''].filter(Boolean).join('\n\n');
        let task = await getTaskByExternal(tx as Db, 'github_prs', id);

        if (!task) {
          task = await createTask(tx as Db, {
            board: project.boardName,
            title,
            description,
            state: logicalState ?? project.initialState,
            externalProvider: 'github_prs',
            externalId: id,
            actor: 'github-prs-adapter',
          });
          return { ok: true, action: 'task_created', key: task.key, state: task.state };
        }

        if (!logicalState) {
          await appendEvent(tx as Db, {
            type: 'webhook.received',
            boardId: project.boardId,
            taskId: task.id,
            actor: 'github-prs-adapter',
            payload: { deliveryId, webhookEvent, status, reason: 'unmapped_status' },
          });
          return { ok: true, action: 'webhook.received' };
        }

        if (task.state === logicalState) {
          return { ok: true, action: 'task_unchanged', key: task.key, state: logicalState };
        }

        const moved = await moveTask(tx as Db, task.key, logicalState, 'github-prs-adapter');
        return { ok: true, action: 'task_moved', key: moved.key, state: logicalState };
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

        const task = await getTaskByExternal(tx as Db, 'github_prs', externalId(repository, number));
        if (!task) return { ok: true, action: 'ignored', reason: 'task_not_found' };

        const comment = await addComment(tx as Db, task.key, {
          author: body.comment?.user?.login ?? 'unknown',
          body: commentText,
          externalId: body.comment?.id != null ? String(body.comment.id) : undefined,
        });
        return { ok: true, action: comment ? 'comment_added' : 'comment_deduplicated' };
      }

      await appendEvent(tx as Db, {
        type: 'webhook.received',
        boardId: project.boardId,
        actor: 'github-prs-adapter',
        payload: { deliveryId, webhookEvent, action: body.action },
      });
      return { ok: true, action: 'webhook.received' };
    });

    if (responsePayload['invalidSignature'] === true) {
      return reply.code(401).send({ ok: false, error: 'invalid_signature' });
    }

    return reply.send(responsePayload);
  });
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
      registerRoutes: ({ app, db }) =>
        githubPrsAdapterPlugin(app as FastifyInstance, { pool: db as pg.Pool }),
    },
    workItems: {
      externalProvider: 'github_prs',
    },
    comments: {
      canMirror: ({ task, author }) =>
        task?.externalProvider === 'github_prs' && author !== 'github-prs-adapter',
      mirror: async ({ db, task, author, body }) => {
        if (!task.externalId) return;
        const match = /^(?<repository>[^#]+)#(?<number>\d+)$/.exec(task.externalId);
        const repository = match?.groups?.['repository'];
        if (!repository) return;
        const project = await resolveProject(db, repository);
        if (!project) return;
        const credentials = await getProjectIntegrationCredentials(db, project.integrationId);
        await mirrorComment(task, author, body, credentials);
      },
    },
  },
};
