import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Db, Task } from '@agentboard/core';
import {
  withTransaction,
  listBoards,
  createTask,
  moveTask,
  getTaskByExternal,
  addComment,
  appendEvent,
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

export function deriveDeliveryId(body: JiraWebhookBody): string | null {
  const event = body.webhookEvent ?? 'unknown';
  const issueId = String(body.issue?.id ?? '');
  if (body.comment?.id != null) {
    return `${event}:${issueId}:${body.comment.id}`;
  }
  if (body.changelog?.id != null) {
    return `${event}:${issueId}:${body.changelog.id}`;
  }
  if (body.issue?.fields?.updated != null) {
    return `${event}:${issueId}:${body.issue.fields.updated}`;
  }
  // No stable identifier — caller must reject the delivery
  return null;
}

// ---- mirrorComment: outbound comment to Jira ----

export async function mirrorComment(task: Task, author: string, body: string): Promise<void> {
  const baseUrl = process.env['JIRA_BASE_URL'];
  const email = process.env['JIRA_EMAIL'];
  const token = process.env['JIRA_API_TOKEN'];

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

  const credentials = Buffer.from(`${email}:${token}`).toString('base64');

  try {
    await fetch(`${baseUrl}/rest/api/3/issue/${task.externalId}/comment`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credentials}`,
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

// ---- Fastify plugin ----

interface PluginOptions {
  pool: pg.Pool;
}

export default async function jiraAdapterPlugin(
  app: FastifyInstance,
  opts: PluginOptions
): Promise<void> {
  const { pool } = opts;

  app.post('/v1/webhooks/jira', async (request, reply) => {
    // 1. Secret check (constant-time)
    const secret = process.env['JIRA_WEBHOOK_SECRET'] ?? '';

    // Reject immediately when no secret is configured — empty-vs-empty would always match
    if (!secret) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' });
    }

    const provided = (request.query as Record<string, string>)['secret'] ?? '';

    // Constant-time compare: pad both to same length so timingSafeEqual doesn't throw
    const maxLen = Math.max(Buffer.byteLength(secret), Buffer.byteLength(provided));
    const a = Buffer.alloc(maxLen, 0);
    const b = Buffer.alloc(maxLen, 0);
    Buffer.from(secret).copy(a);
    Buffer.from(provided).copy(b);

    const secretsMatch =
      crypto.timingSafeEqual(a, b) && Buffer.byteLength(secret) === Buffer.byteLength(provided);

    if (!secretsMatch) {
      return reply.code(401).send({ ok: false, error: 'unauthorized' });
    }

    const body = request.body as JiraWebhookBody;
    const deliveryId = deriveDeliveryId(body);
    if (deliveryId === null) {
      return reply.code(400).send({ ok: false, error: 'no_stable_delivery_id' });
    }
    const webhookEvent = body.webhookEvent ?? '';

    // Run all DB work in a transaction; collect the response payload and send AFTER commit.
    const responsePayload = await withTransaction(pool, async (tx) => {
      // 2. Idempotency: insert processed_webhooks first
      const inserted = await tx.query(
        `INSERT INTO processed_webhooks (provider, delivery_id) VALUES ('jira', $1)
         ON CONFLICT (provider, delivery_id) DO NOTHING`,
        [deliveryId]
      );

      if (inserted.rowCount === 0) {
        return { ok: true, duplicate: true } as Record<string, unknown>;
      }

      // 3. Resolve board by jira project key
      const issueProjectKey = body.issue?.fields?.project?.key;
      if (!issueProjectKey) {
        return { ok: true, action: 'ignored', reason: 'no_project_key' };
      }

      const boards = await listBoards(tx as Db);
      const board = boards.find(
        (b) => b.config.adapters?.jira?.project === issueProjectKey
      );

      if (!board) {
        return { ok: true, action: 'ignored', reason: 'no_board' };
      }

      const jiraConfig = board.config.adapters!.jira!;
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
      if (webhookEvent === 'jira:issue_created') {
        const jiraStatus = body.issue?.fields?.status?.name ?? '';
        const state = jiraConfig.statusMap[jiraStatus] ?? board.config.initialState;

        const task = await createTask(tx as Db, {
          board: board.name,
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
            boardId: board.id,
            actor: 'jira-adapter',
            payload: { deliveryId, webhookEvent, reason: 'no_status_change' },
          });
          return { ok: true, action: 'webhook.received' };
        }

        const newStatusName = statusChange.toString;
        const logicalState = jiraConfig.statusMap[newStatusName];

        if (!logicalState) {
          await appendEvent(tx as Db, {
            type: 'webhook.received',
            boardId: board.id,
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
              board: board.name,
              title: issueTitle,
              description,
              state: board.config.initialState,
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
        boardId: board.id,
        actor: 'jira-adapter',
        payload: { deliveryId, webhookEvent },
      });
      return { ok: true, action: 'webhook.received' };
    });

    // Send response after transaction is committed
    return reply.send(responsePayload);
  });
}
