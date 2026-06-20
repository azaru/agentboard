import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { CapabilityAdapter, Db, EnabledProjectIntegration, Task } from '@agentboard/core';
import {
  withTransaction,
  listEnabledProjectIntegrationsByProvider,
  getProjectIntegrationCredentials,
  listBoards,
  listTasks,
  createTask,
  moveTask,
  getTaskByExternal,
  addComment,
  appendEvent,
  markTaskExternalDeleted,
  restoreTaskExternal,
  InvalidTransitionError,
  ValidationError,
  readStateMap,
} from '@agentboard/core';
import type pg from 'pg';

// ---- ADF (Atlassian Document Format) flattening ----

interface AdfNode {
  type: string;
  text?: string;
  content?: AdfNode[];
}

export function flattenAdf(node: AdfNode): string {
  if (node.type === 'text') {
    return node.text ?? '';
  }
  const childTexts = (node.content ?? []).map(flattenAdf);
  if (node.type === 'paragraph') {
    return childTexts.join('');
  }
  // doc or other block elements: join paragraphs with newlines
  return childTexts.join('\n');
}

// ---- Delivery ID derivation ----

interface JiraStatusChange {
  field: string;
  toString: string;
}

interface JiraWebhookBody {
  webhookEvent?: string;
  issue?: {
    id?: string | number;
    key?: string;
    fields?: {
      summary?: string;
      description?: AdfNode | null;
      status?: { name?: string };
      project?: { key?: string };
      updated?: string;
    };
  };
  comment?: {
    id?: string | number;
    author?: { displayName?: string };
    body?: AdfNode | string;
  };
  changelog?: {
    id?: string | number;
    items?: JiraStatusChange[];
  };
}

interface JiraIssue {
  id?: string;
  key?: string;
  fields?: {
    summary?: string;
    description?: AdfNode | string | null;
    status?: { name?: string };
  };
}

interface JiraSearchPage {
  issues?: JiraIssue[];
  total?: number;
  startAt?: number;
  maxResults?: number;
  isLast?: boolean;
  nextPageToken?: string;
}

export interface JiraSyncResult {
  ok: true;
  provider: 'jira';
  projectKey: string;
  scanned: number;
  created: number;
  moved: number;
  restored: number;
  deleted: number;
  unchanged: number;
  skipped: number;
  tasks: Array<{
    externalId: string;
    key?: string;
    action: 'created' | 'moved' | 'restored' | 'deleted' | 'unchanged' | 'skipped';
    state?: string;
    reason?: string;
  }>;
}

export function deriveDeliveryId(body: JiraWebhookBody): string | null {
  const event = body.webhookEvent ?? 'unknown';
  const issueId = String(body.issue?.id ?? '');
  if (body.comment?.id != null) {
    return `${event}:${issueId}:${body.comment.id}`;
  }
  if (body.changelog?.id != null) {
    return `${event}:${issueId}:${body.changelog.id}`;
  }
  if (event === 'jira:issue_deleted' && issueId) {
    return `${event}:${issueId}`;
  }
  if (body.issue?.fields?.updated != null) {
    return `${event}:${issueId}:${body.issue.fields.updated}`;
  }
  // No stable identifier — caller must reject the delivery
  return null;
}

// ---- mirrorComment: outbound comment to Jira ----

function credentialString(credentials: Record<string, unknown> | null | undefined, key: string): string | undefined {
  const value = credentials?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export async function mirrorComment(
  task: Task,
  author: string,
  body: string,
  credentials?: Record<string, unknown> | null,
  _credentialsRef?: string | null
): Promise<void> {
  const useLegacyEnv = credentials === undefined;
  const baseUrl = credentialString(credentials, 'baseUrl') ?? (useLegacyEnv ? process.env['JIRA_BASE_URL'] : undefined);
  const email = credentialString(credentials, 'email') ?? (useLegacyEnv ? process.env['JIRA_EMAIL'] : undefined);
  const token = credentialString(credentials, 'apiToken') ?? (useLegacyEnv ? process.env['JIRA_API_TOKEN'] : undefined);

  if (!baseUrl || !email || !token || !task.externalId) {
    return;
  }

  const text = `[agentboard] ${author}: ${body}`;
  const adfBody = {
    body: {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text }],
        },
      ],
    },
  };

  const basicAuth = Buffer.from(`${email}:${token}`).toString('base64');

  try {
    await fetch(`${baseUrl.replace(/\/+$/, '')}/rest/api/3/issue/${task.externalId}/comment`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(adfBody),
    });
  } catch {
    // Failure to mirror never throws; caller logs via event if needed
  }
}

// ---- Helpers ----

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: string }).code === '23505'
  );
}

function taskFromRow(row: {
  id: string;
  board_id: string;
  key: string;
  title: string;
  description: string;
  state: string;
  external_provider: string | null;
  external_id: string | null;
  external_deleted_at: Date | null;
  claimed_by: string | null;
  lease_expires_at: Date | null;
  created_at: Date;
  updated_at: Date;
}): Task {
  return {
    id: row.id,
    boardId: row.board_id,
    key: row.key,
    title: row.title,
    description: row.description,
    state: row.state,
    externalProvider: row.external_provider,
    externalId: row.external_id,
    externalDeletedAt: row.external_deleted_at,
    claimedBy: row.claimed_by,
    leaseExpiresAt: row.lease_expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function forceAlignTaskState(
  tx: Db,
  task: Task,
  to: string,
  actor: string
): Promise<Task> {
  const from = task.state;
  const updated = await tx.query<{
    id: string;
    board_id: string;
    key: string;
    title: string;
    description: string;
    state: string;
    external_provider: string | null;
    external_id: string | null;
    external_deleted_at: Date | null;
    claimed_by: string | null;
    lease_expires_at: Date | null;
    created_at: Date;
    updated_at: Date;
  }>(
    `UPDATE tasks SET state = $1, updated_at = now() WHERE id = $2 RETURNING *`,
    [to, task.id]
  );
  const aligned = taskFromRow(updated.rows[0]!);
  await appendEvent(tx, {
    type: 'task.state_changed',
    boardId: task.boardId,
    taskId: task.id,
    actor,
    payload: { from, to, forced: true, source: 'jira-sync' },
  });
  return aligned;
}

// ---- Fastify plugin ----

interface PluginOptions {
  pool: pg.Pool;
}

interface ResolvedJiraProject {
  integrationId: string | null;
  boardId: string;
  boardName: string;
  initialState: string;
  statusMap: Record<string, string>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function jiraDescription(issue: JiraIssue): string {
  const rawDescription = issue.fields?.description;
  if (rawDescription == null) return '';
  return typeof rawDescription === 'string' ? rawDescription : flattenAdf(rawDescription);
}

function requiredCredential(credentials: Record<string, unknown> | null | undefined, key: string): string {
  const value = credentialString(credentials, key);
  if (!value) {
    throw new ValidationError(
      `jira sync requires credential '${key}'`,
      [`jira sync requires credential '${key}'`]
    );
  }
  return value;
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

export async function discoverJiraConfig(
  config: Record<string, unknown>,
  credentials: Record<string, unknown> | null | undefined
): Promise<Record<string, unknown>> {
  const projectKey = credentialString(config, 'projectKey');
  const baseUrl = credentialString(credentials, 'baseUrl');
  const email = credentialString(credentials, 'email');
  const apiToken = credentialString(credentials, 'apiToken');
  if (!projectKey || !baseUrl || !email || !apiToken) {
    throw new ValidationError(
      'jira discovery requires projectKey, baseUrl, email, and apiToken',
      ['jira discovery requires projectKey, baseUrl, email, and apiToken']
    );
  }

  const root = baseUrl.replace(/\/+$/, '');
  const authHeader = `Basic ${Buffer.from(`${email}:${apiToken}`).toString('base64')}`;
  const project = asRecord(await fetchJson(
    `${root}/rest/api/3/project/${encodeURIComponent(projectKey)}`,
    { headers: { Authorization: authHeader, Accept: 'application/json' } },
    'jira project'
  ));
  const statusesPayload = await fetchJson(
    `${root}/rest/api/3/project/${encodeURIComponent(projectKey)}/statuses`,
    { headers: { Authorization: authHeader, Accept: 'application/json' } },
    'jira statuses'
  );

  const statuses = new Set<string>();
  const statusOrder: string[] = [];
  if (Array.isArray(statusesPayload)) {
    for (const issueType of statusesPayload) {
      const issueTypeRecord = asRecord(issueType);
      const issueStatuses = Array.isArray(issueTypeRecord['statuses']) ? issueTypeRecord['statuses'] : [];
      for (const status of issueStatuses) {
        const statusRecord = asRecord(status);
        const name = credentialString(statusRecord, 'name');
        if (name && !statuses.has(name)) {
          statuses.add(name);
          statusOrder.push(name);
        }
      }
    }
  }

  const stateMap = readStateMap(config, ['statusMap']);
  return {
    ...config,
    projectKey,
    project: {
      id: credentialString(project, 'id'),
      key: credentialString(project, 'key') ?? projectKey,
      name: credentialString(project, 'name'),
      self: credentialString(project, 'self'),
    },
    availableStatuses: statusOrder,
    statusOrder,
    stateMap,
    statusMap: stateMap,
  };
}

async function fetchJiraIssues(
  credentials: Record<string, unknown> | null,
  projectKey: string
): Promise<JiraIssue[]> {
  const baseUrl = requiredCredential(credentials, 'baseUrl').replace(/\/+$/, '');
  const email = requiredCredential(credentials, 'email');
  const token = requiredCredential(credentials, 'apiToken');
  const authHeader = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
  const fields = 'summary,description,status';
  const jql = `project = ${projectKey} ORDER BY created ASC`;

  const request = async (url: string): Promise<Response> =>
    fetch(url, {
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
      },
    });

  const issues: JiraIssue[] = [];
  let nextPageToken: string | undefined;
  let useLegacySearch = false;
  let startAt = 0;

  for (let page = 0; page < 100; page += 1) {
    const params = new URLSearchParams({ jql, fields, maxResults: '100' });
    if (nextPageToken) params.set('nextPageToken', nextPageToken);
    if (useLegacySearch) params.set('startAt', String(startAt));

    const path = useLegacySearch ? '/rest/api/3/search' : '/rest/api/3/search/jql';
    let response = await request(`${baseUrl}${path}?${params.toString()}`);
    if (!useLegacySearch && [404, 405, 410].includes(response.status)) {
      useLegacySearch = true;
      const legacyParams = new URLSearchParams({ jql, fields, maxResults: '100', startAt: '0' });
      response = await request(`${baseUrl}/rest/api/3/search?${legacyParams.toString()}`);
    }
    if (!response.ok) {
      throw new ValidationError(
        `jira issue sync failed with HTTP ${response.status}`,
        [`jira issue sync failed with HTTP ${response.status}`]
      );
    }

    const pageBody = await response.json() as JiraSearchPage;
    const pageIssues = Array.isArray(pageBody.issues) ? pageBody.issues : [];
    issues.push(...pageIssues);

    if (useLegacySearch) {
      const returned = pageIssues.length;
      startAt = (pageBody.startAt ?? startAt) + returned;
      const total = pageBody.total ?? issues.length;
      if (returned === 0 || startAt >= total) break;
      continue;
    }

    nextPageToken = typeof pageBody.nextPageToken === 'string' ? pageBody.nextPageToken : undefined;
    if (pageBody.isLast === true || !nextPageToken) break;
  }

  return issues;
}

export async function syncJiraIntegration(
  pool: pg.Pool,
  integration: EnabledProjectIntegration,
  credentials: Record<string, unknown> | null,
  actor = 'jira-sync'
): Promise<JiraSyncResult> {
  if (integration.provider !== 'jira') {
    throw new ValidationError('integration provider must be jira', ['integration provider must be jira']);
  }

  const config = asRecord(integration.config);
  const projectKey = credentialString(config, 'projectKey');
  if (!projectKey) {
    throw new ValidationError(
      'jira sync requires config.projectKey',
      ['jira sync requires config.projectKey']
    );
  }

  const statusMap = readStateMap(config, ['statusMap']);
  const knownStates = integration.board.config.states;
  for (const [jiraStatus, logicalState] of Object.entries(statusMap)) {
    if (!knownStates[logicalState]) {
      throw new ValidationError(
        `jira status '${jiraStatus}' maps to undeclared state '${logicalState}'`,
        [`jira status '${jiraStatus}' maps to undeclared state '${logicalState}'`]
      );
    }
  }

  const issues = await fetchJiraIssues(credentials, projectKey);
  const result: JiraSyncResult = {
    ok: true,
    provider: 'jira',
    projectKey,
    scanned: issues.length,
    created: 0,
    moved: 0,
    restored: 0,
    deleted: 0,
    unchanged: 0,
    skipped: 0,
    tasks: [],
  };

  await withTransaction(pool, async (tx) => {
    const seenIssueKeys = new Set<string>();
    for (const issue of issues) {
      const issueKey = issue.key;
      if (!issueKey) {
        result.skipped += 1;
        result.tasks.push({ externalId: '', action: 'skipped', reason: 'missing_issue_key' });
        continue;
      }
      seenIssueKeys.add(issueKey);

      const jiraStatus = issue.fields?.status?.name ?? '';
      const state = statusMap[jiraStatus] ?? integration.board.config.initialState;
      if (!knownStates[state]) {
        result.skipped += 1;
        result.tasks.push({ externalId: issueKey, action: 'skipped', reason: `state_not_declared:${state}` });
        continue;
      }

      const title = issue.fields?.summary ?? issueKey;
      const description = jiraDescription(issue);
      let task = await getTaskByExternal(tx as Db, 'jira', issueKey);

      if (!task) {
        try {
          task = await createTask(tx as Db, {
            board: integration.board.name,
            title,
            description,
            state,
            externalProvider: 'jira',
            externalId: issueKey,
            actor,
          });
        } catch (createErr) {
          if (isUniqueViolation(createErr)) {
            task = await getTaskByExternal(tx as Db, 'jira', issueKey);
          }
          if (!task) throw createErr;
        }
        result.created += 1;
        result.tasks.push({ externalId: issueKey, key: task.key, action: 'created', state: task.state });
        continue;
      }

      let restoredThisIssue = false;
      if (task.externalDeletedAt) {
        const restored = await restoreTaskExternal(tx as Db, 'jira', issueKey, actor);
        if (restored) {
          task = restored;
          result.restored += 1;
          restoredThisIssue = true;
        }
      }

      if (task.state === state) {
        if (restoredThisIssue) {
          result.tasks.push({ externalId: issueKey, key: task.key, action: 'restored', state });
        } else {
          result.unchanged += 1;
          result.tasks.push({ externalId: issueKey, key: task.key, action: 'unchanged', state });
        }
        continue;
      }

      let aligned: Task;
      try {
        aligned = await moveTask(tx as Db, task.key, state, actor);
      } catch (err) {
        if (!(err instanceof InvalidTransitionError)) throw err;
        aligned = await forceAlignTaskState(tx as Db, task, state, actor);
      }
      result.moved += 1;
      result.tasks.push({ externalId: issueKey, key: aligned.key, action: 'moved', state });
    }

    const activeJiraTasks = await listTasks(tx as Db, {
      board: integration.board.name,
      externalProvider: 'jira',
    });
    for (const task of activeJiraTasks) {
      if (!task.externalId?.startsWith(`${projectKey}-`)) continue;
      if (seenIssueKeys.has(task.externalId)) continue;
      const deleted = await markTaskExternalDeleted(tx as Db, 'jira', task.externalId, actor);
      if (!deleted) continue;
      result.deleted += 1;
      result.tasks.push({ externalId: task.externalId, key: deleted.key, action: 'deleted', state: deleted.state });
    }

    await appendEvent(tx as Db, {
      type: 'integration.sync_completed',
      boardId: integration.board.id,
      actor,
      payload: {
        provider: 'jira',
        integrationId: integration.id,
        projectKey,
        scanned: result.scanned,
        created: result.created,
        moved: result.moved,
        restored: result.restored,
        deleted: result.deleted,
        unchanged: result.unchanged,
        skipped: result.skipped,
      },
    });
  });

  return result;
}

async function resolveJiraProjects(tx: Db, jiraProjectKey: string): Promise<ResolvedJiraProject[]> {
  const resolved: ResolvedJiraProject[] = [];
  const integrations = await listEnabledProjectIntegrationsByProvider(tx, 'jira');
  for (const integration of integrations) {
    const config = asRecord(integration.config);
    if (config['projectKey'] !== jiraProjectKey) continue;
    resolved.push({
      integrationId: integration.id,
      boardId: integration.board.id,
      boardName: integration.board.name,
      initialState: integration.board.config.initialState,
      statusMap: readStateMap(config, ['statusMap']),
    });
  }
  if (resolved.length > 0) return resolved;

  // Transitional fallback: legacy DSL adapters.jira config.
  const boards = await listBoards(tx);
  const legacyBoard = boards.find(
    (board) => board.config.adapters?.jira?.project === jiraProjectKey
  );
  if (!legacyBoard?.config.adapters?.jira) return [];
  return [{
    integrationId: null,
    boardId: legacyBoard.id,
    boardName: legacyBoard.name,
    initialState: legacyBoard.config.initialState,
    statusMap: legacyBoard.config.adapters.jira.statusMap,
  }];
}

function secretMatches(secret: string, provided: string): boolean {
  if (!secret) return false;
  const maxLen = Math.max(Buffer.byteLength(secret), Buffer.byteLength(provided));
  const a = Buffer.alloc(maxLen, 0);
  const b = Buffer.alloc(maxLen, 0);
  Buffer.from(secret).copy(a);
  Buffer.from(provided).copy(b);
  return crypto.timingSafeEqual(a, b) && Buffer.byteLength(secret) === Buffer.byteLength(provided);
}

export default async function jiraAdapterPlugin(
  app: FastifyInstance,
  opts: PluginOptions
): Promise<void> {
  const { pool } = opts;

  app.post('/v1/webhooks/jira', async (request, reply) => {
    const body = request.body as JiraWebhookBody;
    const deliveryId = deriveDeliveryId(body);
    if (deliveryId === null) {
      return reply.code(400).send({ ok: false, error: 'no_stable_delivery_id' });
    }
    const webhookEvent = body.webhookEvent ?? '';
    const issueProjectKey = body.issue?.fields?.project?.key;
    if (!issueProjectKey) {
      return reply.send({ ok: true, action: 'ignored', reason: 'no_project_key' });
    }
    const providedSecret = (request.query as Record<string, string>)['secret'] ?? '';

    // Run all DB work in a transaction; collect the response payload and send AFTER commit.
    const responsePayload = await withTransaction(pool, async (tx) => {
      // 1. Resolve project integration by Jira project key, fallback to legacy DSL.
      const jiraProjects = await resolveJiraProjects(tx as Db, issueProjectKey);
      if (jiraProjects.length === 0) {
        return { ok: true, action: 'ignored', reason: 'no_project' };
      }

      let jiraProject: ResolvedJiraProject | null = null;
      for (const candidate of jiraProjects) {
        const credentials = candidate.integrationId
          ? await getProjectIntegrationCredentials(tx as Db, candidate.integrationId)
          : null;
        const secret = candidate.integrationId
          ? credentialString(credentials, 'webhookSecret') ?? ''
          : process.env['JIRA_WEBHOOK_SECRET'] ?? '';
        if (secretMatches(secret, providedSecret)) {
          jiraProject = candidate;
          break;
        }
      }
      if (!jiraProject) {
        return { ok: false, unauthorized: true };
      }

      // 2. Idempotency: insert processed_webhooks after auth.
      const inserted = await tx.query(
        `INSERT INTO processed_webhooks (provider, delivery_id) VALUES ('jira', $1)
         ON CONFLICT (provider, delivery_id) DO NOTHING`,
        [deliveryId]
      );

      if (inserted.rowCount === 0) {
        return { ok: true, duplicate: true } as Record<string, unknown>;
      }

      const issueKey = body.issue?.key;
      const issueTitle = body.issue?.fields?.summary ?? issueKey ?? 'Untitled';
      const rawDescription = body.issue?.fields?.description;
      const description =
        rawDescription != null
          ? typeof rawDescription === 'string'
            ? rawDescription
            : flattenAdf(rawDescription)
          : '';

      // 4. Handle by event type
      if (webhookEvent === 'jira:issue_deleted') {
        if (!issueKey) {
          return { ok: true, action: 'ignored', reason: 'no_issue_key' };
        }
        const task = await markTaskExternalDeleted(tx as Db, 'jira', issueKey, 'jira-adapter');
        return task
          ? { ok: true, action: 'task_external_deleted', key: task.key }
          : { ok: true, action: 'ignored', reason: 'task_not_found' };
      }

      if (webhookEvent === 'jira:issue_created') {
        const jiraStatus = body.issue?.fields?.status?.name ?? '';
        const state = jiraProject.statusMap[jiraStatus] ?? jiraProject.initialState;

        const task = await createTask(tx as Db, {
          board: jiraProject.boardName,
          title: issueTitle,
          description,
          state,
          externalProvider: 'jira',
          externalId: issueKey,
          actor: 'jira-adapter',
        });

        return { ok: true, action: 'task_created', key: task.key };
      }

      if (webhookEvent === 'jira:issue_updated') {
        const statusChange = (body.changelog?.items ?? []).find(
          (item) => item.field === 'status'
        );

        if (!statusChange) {
          await appendEvent(tx as Db, {
            type: 'webhook.received',
            boardId: jiraProject.boardId,
            actor: 'jira-adapter',
            payload: { deliveryId, webhookEvent, reason: 'no_status_change' },
          });
          return { ok: true, action: 'webhook.received' };
        }

        const newStatusName = statusChange.toString;
        const logicalState = jiraProject.statusMap[newStatusName];

        if (!logicalState) {
          await appendEvent(tx as Db, {
            type: 'webhook.received',
            boardId: jiraProject.boardId,
            actor: 'jira-adapter',
            payload: { deliveryId, webhookEvent, jiraStatus: newStatusName, reason: 'unmapped_status' },
          });
          return { ok: true, action: 'webhook.received' };
        }

        // Look up task, create if unknown
        let task: Task | null = issueKey
          ? await getTaskByExternal(tx as Db, 'jira', issueKey)
          : null;

        if (!task) {
          try {
            task = await createTask(tx as Db, {
              board: jiraProject.boardName,
              title: issueTitle,
              description,
              state: jiraProject.initialState,
              externalProvider: 'jira',
              externalId: issueKey,
              actor: 'jira-adapter',
            });
          } catch (createErr: unknown) {
            // Concurrent delivery already created the task (unique constraint violation)
            if (isUniqueViolation(createErr) && issueKey) {
              task = await getTaskByExternal(tx as Db, 'jira', issueKey);
            }
            if (!task) throw createErr;
          }
        }

        const moved = await moveTask(tx as Db, task.key, logicalState, 'jira-adapter');
        return { ok: true, action: 'task_moved', key: moved.key, state: logicalState };
      }

      if (webhookEvent === 'comment_created') {
        const rawCommentBody = body.comment?.body;
        const commentText =
          rawCommentBody != null
            ? typeof rawCommentBody === 'string'
              ? rawCommentBody
              : flattenAdf(rawCommentBody)
            : '';

        // Skip echo comments
        if (commentText.startsWith('[agentboard]')) {
          return { ok: true, action: 'skipped', reason: 'echo_marker' };
        }

        if (!issueKey) {
          return { ok: true, action: 'ignored', reason: 'no_issue_key' };
        }

        const task: Task | null = await getTaskByExternal(tx as Db, 'jira', issueKey);
        if (!task) {
          return { ok: true, action: 'ignored', reason: 'task_not_found' };
        }

        const commentAuthor = body.comment?.author?.displayName ?? 'unknown';
        const externalCommentId =
          body.comment?.id != null ? String(body.comment.id) : undefined;

        const comment = await addComment(tx as Db, task.key, {
          author: commentAuthor,
          body: commentText,
          externalId: externalCommentId,
        });

        const action = comment ? 'comment_added' : 'comment_deduplicated';
        return { ok: true, action };
      }

      // Unknown event type
      await appendEvent(tx as Db, {
        type: 'webhook.received',
        boardId: jiraProject.boardId,
        actor: 'jira-adapter',
        payload: { deliveryId, webhookEvent },
      });
      return { ok: true, action: 'webhook.received' };
    });

    if (responsePayload['unauthorized'] === true) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' });
    }

    // Send response after transaction is committed
    return reply.send(responsePayload);
  });
}

export const jiraAdapter: CapabilityAdapter = {
  provider: 'jira',
  displayName: 'Jira',
  kind: 'work_items',
  supportsProjectIntegration: true,
  capabilities: {
    discover: {
      discoverConfig: ({ config, credentials }) => discoverJiraConfig(config, credentials),
    },
    sync: {
      sync: ({ db, integration, credentials, actor }) =>
        syncJiraIntegration(db as pg.Pool, integration, credentials ?? null, actor),
    },
    webhooks: {
      registerRoutes: ({ app, db }) =>
        jiraAdapterPlugin(app as FastifyInstance, { pool: db as pg.Pool }),
    },
    workItems: {
      externalProvider: 'jira',
      stateMapAliases: ['statusMap'],
    },
    comments: {
      canMirror: ({ task, author }) =>
        task?.externalProvider === 'jira' && author !== 'jira' && author !== 'jira-adapter',
      mirror: async ({ db, task, author, body }) => {
        const jiraProjectKey = task.externalId?.split('-')[0];
        const integrations = jiraProjectKey
          ? await listEnabledProjectIntegrationsByProvider(db, 'jira')
          : [];
        const integration = integrations.find(candidate => candidate.config['projectKey'] === jiraProjectKey);
        const credentials = integration
          ? await getProjectIntegrationCredentials(db, integration.id)
          : undefined;
        await mirrorComment(task, author, body, credentials, integration?.credentialsRef);
      },
    },
  },
};
