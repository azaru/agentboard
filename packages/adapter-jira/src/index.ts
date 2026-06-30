import crypto from 'node:crypto';
import type {
  CapabilityAdapter,
  EnabledProjectIntegration,
  JiraProjectBoardMapping,
  SyncRuntime,
  Task,
  WebhookRequest,
  WebhookResponse,
  WebhookRuntime,
} from '@agentboard/core';
import {
  ValidationError,
  readStateMap,
} from '@agentboard/core';
import {
  createJiraIssueComment,
  credentialString,
  fetchJiraIssueComments,
  fetchJiraIssues,
  fetchJiraJson,
  transitionJiraIssueToStatus,
  jiraBasicAuthHeader,
  listJiraProjects,
  normalizeAtlassianBaseUrl,
} from './client.js';
export {
  deriveDeliveryId,
  flattenAdf,
  normalizeJiraComment,
  normalizeJiraIssueFromSync,
  normalizeJiraSyncComment,
  normalizeJiraIssueFromWebhook,
  normalizeJiraStatusChange,
} from './normalizers.js';
import {
  deriveDeliveryId,
  normalizeJiraComment,
  normalizeJiraIssueFromSync,
  normalizeJiraSyncComment,
  normalizeJiraIssueFromWebhook,
  normalizeJiraStatusChange,
  type JiraWebhookBody,
} from './normalizers.js';

// ---- Delivery ID derivation ----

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
  commentsImported: number;
  commentsDeduplicated: number;
  commentsSkipped: number;
  tasks: Array<{
    externalId: string;
    key?: string;
    action: 'created' | 'moved' | 'restored' | 'deleted' | 'unchanged' | 'skipped';
    state?: string;
    reason?: string;
  }>;
}

export async function mirrorComment(
  task: Task,
  author: string,
  body: string,
  credentials?: Record<string, unknown> | null,
  _credentialsRef?: string | null
): Promise<void> {
  const useEnvCredentials = credentials === undefined;
  const baseUrl = credentialString(credentials, 'baseUrl') ?? (useEnvCredentials ? process.env['JIRA_BASE_URL'] : undefined);
  const email = credentialString(credentials, 'email') ?? (useEnvCredentials ? process.env['JIRA_EMAIL'] : undefined);
  const token = credentialString(credentials, 'apiToken') ?? (useEnvCredentials ? process.env['JIRA_API_TOKEN'] : undefined);

  if (!baseUrl || !email || !token || !task.externalId) {
    return;
  }

  const text = `[agentboard] ${author}: ${body}`;
  try {
    await createJiraIssueComment({
      baseUrl,
      email,
      apiToken: token,
      issueKey: task.externalId,
      text,
    });
  } catch {
    // Failure to mirror never throws; caller logs via event if needed
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function jiraProjectKeyForTask(task: Task): string | null {
  const key = task.externalId?.split('-')[0]?.trim();
  return key || null;
}

function jiraStatusForLogicalState(config: Record<string, unknown>, state: string): string | null {
  const stateMap = readStateMap(config, ['statusMap']);
  const matches = Object.entries(stateMap)
    .filter(([, logicalState]) => logicalState === state)
    .map(([jiraStatus]) => jiraStatus);
  if (matches.length === 1) return matches[0]!;
  if (matches.length > 1) {
    const ordered = ['statusOrder', 'availableStatuses']
      .flatMap(key => Array.isArray(config[key]) ? config[key] as unknown[] : [])
      .filter((item): item is string => typeof item === 'string');
    const preferred = ordered.find(status => matches.includes(status));
    if (preferred) return preferred;
  }
  return null;
}

function normalizedStatusToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function mappedOrInferredJiraState(
  statusMap: Record<string, string>,
  jiraStatus: string,
  knownStates?: Record<string, unknown>,
): string | null {
  const direct = statusMap[jiraStatus];
  if (direct) return direct;
  const normalizedJiraStatus = normalizedStatusToken(jiraStatus);
  const mappedByStatusName = Object.entries(statusMap).find(([candidate]) =>
    normalizedStatusToken(candidate) === normalizedJiraStatus
  );
  if (mappedByStatusName) return mappedByStatusName[1];
  const mappedByLogicalState = Object.values(statusMap).find((logicalState) =>
    normalizedStatusToken(logicalState) === normalizedJiraStatus
  );
  if (mappedByLogicalState) return mappedByLogicalState;
  const stateKey = Object.keys(knownStates ?? {}).find((candidate) =>
    normalizedStatusToken(candidate) === normalizedJiraStatus
  );
  return stateKey ?? null;
}

function jiraStateOrInitial(
  statusMap: Record<string, string>,
  jiraStatus: string,
  initialState: string,
  knownStates?: Record<string, unknown>,
): string {
  return mappedOrInferredJiraState(statusMap, jiraStatus, knownStates) ?? initialState;
}

async function importIssueComments(input: {
  runtime: SyncRuntime;
  issueKey: string;
  comments: Awaited<ReturnType<typeof fetchJiraIssueComments>>;
  scope: {
    projectId: string;
    projectSlug: string;
    initialState: string;
  };
  result: JiraSyncResult;
}): Promise<void> {
  for (const jiraComment of input.comments) {
    const normalizedComment = normalizeJiraSyncComment(jiraComment);
    if (!normalizedComment.externalCommentId || !normalizedComment.body.trim() || normalizedComment.echo) {
      input.result.commentsSkipped += 1;
      continue;
    }

    const comment = await input.runtime.comments.addExternal({
      provider: 'jira',
      externalId: input.issueKey,
      scope: input.scope,
      author: normalizedComment.author,
      body: normalizedComment.body,
      externalCommentId: normalizedComment.externalCommentId,
    });

    if (comment.action === 'added') {
      input.result.commentsImported += 1;
    } else if (comment.action === 'deduplicated') {
      input.result.commentsDeduplicated += 1;
    } else {
      input.result.commentsSkipped += 1;
    }
  }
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

  const root = normalizeAtlassianBaseUrl(baseUrl);
  const authHeader = jiraBasicAuthHeader(email, apiToken);
  const project = asRecord(await fetchJiraJson(
    `${root}/rest/api/3/project/${encodeURIComponent(projectKey)}`,
    { headers: { Authorization: authHeader, Accept: 'application/json' } },
    'jira project'
  ));
  const statusesPayload = await fetchJiraJson(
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

export async function syncJiraIntegration(
  runtime: SyncRuntime,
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
  const knownStates = integration.project.config.states;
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
    commentsImported: 0,
    commentsDeduplicated: 0,
    commentsSkipped: 0,
    tasks: [],
  };

  await runtime.transaction(async (txRuntime) => {
    const seenIssueKeys = new Set<string>();
    const scope = {
      projectId: integration.project.id,
      projectSlug: integration.project.slug,
      initialState: integration.project.config.initialState,
    };
    for (const issue of issues) {
      const issueKey = issue.key;
      if (!issueKey) {
        result.skipped += 1;
        result.tasks.push({ externalId: '', action: 'skipped', reason: 'missing_issue_key' });
        continue;
      }
      seenIssueKeys.add(issueKey);

      const normalizedIssue = normalizeJiraIssueFromSync(issue);
      const jiraStatus = normalizedIssue.statusName;
      const state = jiraStateOrInitial(statusMap, jiraStatus, integration.project.config.initialState, knownStates);
      if (!knownStates[state]) {
        result.skipped += 1;
        result.tasks.push({ externalId: issueKey, action: 'skipped', reason: `state_not_declared:${state}` });
        continue;
      }

      const synced = await txRuntime.workItems.upsert({
        provider: 'jira',
        externalId: issueKey,
        scope,
        title: normalizedIssue.title,
        description: normalizedIssue.description,
        state,
        metadata: normalizedIssue.metadata,
        actor,
      });

      let task = synced.task;
      if (synced.action === 'created') {
        result.created += 1;
        result.tasks.push({ externalId: issueKey, key: task.key, action: 'created', state: task.state });
      } else {
        let restoredThisIssue = false;
        if (task.externalDeletedAt) {
          const restored = await txRuntime.workItems.restore({
            provider: 'jira',
            externalId: issueKey,
            scope,
            actor,
          });
          if (restored.task && restored.action === 'restored') {
            task = restored.task;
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
        } else {
          const aligned = await txRuntime.workItems.alignState({
            provider: 'jira',
            externalId: issueKey,
            scope,
            title: normalizedIssue.title,
            description: normalizedIssue.description,
            metadata: normalizedIssue.metadata,
            to: state,
            actor,
            forcedSource: 'jira-sync',
          });
          task = aligned.task;
          result.moved += 1;
          result.tasks.push({ externalId: issueKey, key: aligned.task.key, action: 'moved', state });
        }
      }

      await importIssueComments({
        runtime: txRuntime,
        issueKey,
        comments: await fetchJiraIssueComments(credentials, issueKey),
        scope,
        result,
      });
    }

    const activeJiraTasks = await txRuntime.workItems.list({
      scope: {
        projectId: integration.project.id,
      },
      provider: 'jira',
    });
    for (const task of activeJiraTasks) {
      if (!task.externalId?.startsWith(`${projectKey}-`)) continue;
      if (seenIssueKeys.has(task.externalId)) continue;
      const deleted = await txRuntime.workItems.delete({
        provider: 'jira',
        externalId: task.externalId,
        scope,
        actor,
      });
      if (!deleted.task) continue;
      result.deleted += 1;
      result.tasks.push({ externalId: task.externalId, key: deleted.task.key, action: 'deleted', state: deleted.task.state });
    }

    await txRuntime.workItems.recordEvent({
      type: 'integration.sync_completed',
      scope: {
        projectId: integration.project.id,
      },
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
        commentsImported: result.commentsImported,
        commentsDeduplicated: result.commentsDeduplicated,
        commentsSkipped: result.commentsSkipped,
      },
    });
  });

  return result;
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

function firstQueryValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export async function handleJiraWebhook(input: {
  request: WebhookRequest;
  runtime: WebhookRuntime;
}): Promise<WebhookResponse> {
  const { runtime } = input;
  const body = input.request.body as JiraWebhookBody;
  const deliveryId = deriveDeliveryId(body);
  if (deliveryId === null) {
    return { status: 400, body: { ok: false, error: 'no_stable_delivery_id' } };
  }
  const webhookEvent = body.webhookEvent ?? '';
  const normalizedIssue = normalizeJiraIssueFromWebhook(body);
  const issueProjectKey = normalizedIssue.projectKey;
  if (!issueProjectKey) {
    return { body: { ok: true, action: 'ignored', reason: 'no_project_key' } };
  }
  const providedSecret = firstQueryValue(input.request.query['secret']);

  // Run all state changes in a transaction; collect the response payload and send AFTER commit.
  const responsePayload = await runtime.transaction(async (txRuntime) => {
    const jiraProjects = await txRuntime.jiraBoardMappings.resolveProjectMappings(issueProjectKey);
    if (jiraProjects.length === 0) {
      return { ok: true, action: 'ignored', reason: 'no_project' };
    }

    let jiraProject: JiraProjectBoardMapping | null = null;
    for (const candidate of jiraProjects) {
      const credentials = await txRuntime.credentials.get(candidate.integrationId);
      const secret = credentialString(credentials, 'webhookSecret') ?? '';
      if (secretMatches(secret, providedSecret)) {
        jiraProject = candidate;
        break;
      }
    }
    if (!jiraProject) {
      return { ok: false, unauthorized: true };
    }

    const inserted = await txRuntime.deliveries.record('jira', deliveryId);
    if (!inserted) {
      return { ok: true, duplicate: true } as Record<string, unknown>;
    }

    const issueKey = normalizedIssue.key;

    // 4. Handle by event type
    if (webhookEvent === 'jira:issue_deleted') {
      if (!issueKey) {
        return { ok: true, action: 'ignored', reason: 'no_issue_key' };
      }
      const deleted = await txRuntime.workItems.delete({
        provider: 'jira',
        externalId: issueKey,
        scope: jiraProject,
        actor: 'jira-adapter',
      });
      return deleted.task
        ? { ok: true, action: 'task_external_deleted', key: deleted.task.key }
        : { ok: true, action: 'ignored', reason: 'task_not_found' };
    }

    if (webhookEvent === 'jira:issue_created') {
      if (!issueKey) {
        return { ok: true, action: 'ignored', reason: 'no_issue_key' };
      }
      const jiraStatus = normalizedIssue.statusName;
      const state = jiraStateOrInitial(jiraProject.statusMap, jiraStatus, jiraProject.initialState);
      const synced = await txRuntime.workItems.upsert({
        provider: 'jira',
        externalId: issueKey,
        scope: jiraProject,
        title: normalizedIssue.title,
        description: normalizedIssue.description,
        state,
        metadata: normalizedIssue.metadata,
        actor: 'jira-adapter',
      });

      return {
        ok: true,
        action: synced.action === 'created' ? 'task_created' : 'task_unchanged',
        key: synced.task.key,
        state: synced.task.state,
      };
    }

    if (webhookEvent === 'jira:issue_updated') {
      const newStatusName = normalizeJiraStatusChange(body);
      if (!newStatusName) {
        if (!issueKey) {
          return { ok: true, action: 'ignored', reason: 'no_issue_key' };
        }
        const synced = await txRuntime.workItems.upsert({
          provider: 'jira',
          externalId: issueKey,
          scope: jiraProject,
          title: normalizedIssue.title,
          description: normalizedIssue.description,
          state: jiraStateOrInitial(jiraProject.statusMap, normalizedIssue.statusName, jiraProject.initialState),
          metadata: normalizedIssue.metadata,
          actor: 'jira-adapter',
        });
        await txRuntime.workItems.recordEvent({
          scope: jiraProject,
          actor: 'jira-adapter',
          payload: {
            deliveryId,
            webhookEvent,
            reason: 'no_status_change',
            taskKey: synced.task.key,
          },
        });
        return { ok: true, action: synced.action === 'created' ? 'task_created' : 'task_unchanged', key: synced.task.key };
      }

      const logicalState = mappedOrInferredJiraState(jiraProject.statusMap, newStatusName);

      if (!logicalState) {
        await txRuntime.workItems.recordEvent({
          scope: jiraProject,
          actor: 'jira-adapter',
          payload: { deliveryId, webhookEvent, jiraStatus: newStatusName, reason: 'unmapped_status' },
        });
        return { ok: true, action: 'webhook.received' };
      }

      if (!issueKey) {
        return { ok: true, action: 'ignored', reason: 'no_issue_key' };
      }

      const synced = await txRuntime.workItems.move({
        provider: 'jira',
        externalId: issueKey,
        scope: jiraProject,
        title: normalizedIssue.title,
        description: normalizedIssue.description,
        metadata: normalizedIssue.metadata,
        to: logicalState,
        createState: jiraProject.initialState,
        actor: 'jira-adapter',
      });
      // issue_updated is a status transition: a task that had to be created on the
      // fly is still reported as moved into the requested status.
      const action = synced.action === 'unchanged' ? 'task_unchanged' : 'task_moved';
      return { ok: true, action, key: synced.task.key, state: logicalState };
    }

    if (webhookEvent === 'comment_created') {
      const normalizedComment = normalizeJiraComment(body);

      // Skip echo comments
      if (normalizedComment.echo) {
        return { ok: true, action: 'skipped', reason: 'echo_marker' };
      }

      if (!issueKey) {
        return { ok: true, action: 'ignored', reason: 'no_issue_key' };
      }

      const comment = await txRuntime.comments.addExternal({
        provider: 'jira',
        externalId: issueKey,
        scope: jiraProject,
        author: normalizedComment.author,
        body: normalizedComment.body,
        externalCommentId: normalizedComment.externalCommentId,
      });

      if (comment.action === 'task_not_found') {
        return { ok: true, action: 'ignored', reason: 'task_not_found' };
      }
      const action = comment.action === 'added' ? 'comment_added' : 'comment_deduplicated';
      return { ok: true, action };
    }

    // Unknown event type
    await txRuntime.workItems.recordEvent({
      scope: jiraProject,
      actor: 'jira-adapter',
      payload: { deliveryId, webhookEvent },
    });
    return { ok: true, action: 'webhook.received' };
  });

  if (responsePayload['unauthorized'] === true) {
    return { status: 401, body: { ok: false, error: 'unauthorized' } };
  }

  // Send response after transaction is committed
  return { body: responsePayload };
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
    catalog: {
      listCatalog: async ({ resource, credentials }) => {
        if (resource === 'projects') {
          const projects = await listJiraProjects(credentials ?? null);
          return {
            resource,
            options: projects.map(project => ({
              value: project.key,
              label: project.name ? `${project.key} — ${project.name}` : project.key,
              detail: project.id,
            })),
          };
        }
        throw new ValidationError(
          `jira catalog resource '${resource}' is not supported`,
          [`jira catalog resource '${resource}' is not supported`]
        );
      },
    },
    sync: {
      sync: ({ runtime, integration, credentials, actor }) =>
        syncJiraIntegration(runtime, integration, credentials ?? null, actor),
    },
    webhooks: {
      method: 'POST',
      path: '/v1/webhooks/jira',
      handle: handleJiraWebhook,
    },
    workItems: {
      externalProvider: 'jira',
      stateMapAliases: ['statusMap'],
      selectIntegration: ({ task, integrations }) => {
        const jiraProjectKey = jiraProjectKeyForTask(task);
        if (!jiraProjectKey) return null;
        return integrations.find(candidate => candidate.config['projectKey'] === jiraProjectKey) ?? null;
      },
      transition: async ({ task, to, integration, credentials }) => {
        if (task.externalProvider !== 'jira' || !task.externalId) {
          return { action: 'skipped', reason: 'task_not_jira' };
        }
        const targetStatus = jiraStatusForLogicalState(integration.config, to);
        if (!targetStatus) {
          return { action: 'skipped', reason: 'unmapped_or_ambiguous_state' };
        }
        const baseUrl = credentialString(credentials, 'baseUrl');
        const email = credentialString(credentials, 'email');
        const token = credentialString(credentials, 'apiToken');
        if (!baseUrl || !email || !token) {
          return { action: 'skipped', externalStatus: targetStatus, reason: 'missing_credentials' };
        }
        const action = await transitionJiraIssueToStatus({
          baseUrl,
          email,
          apiToken: token,
          issueKey: task.externalId,
          statusName: targetStatus,
        });
        return { action, externalStatus: targetStatus };
      },
    },
    comments: {
      canMirror: ({ task, author }) =>
        task?.externalProvider === 'jira' && author !== 'jira' && author !== 'jira-adapter',
      selectIntegration: ({ task, integrations }) => {
        const jiraProjectKey = task.externalId?.split('-')[0];
        if (!jiraProjectKey) return null;
        return integrations.find(candidate => candidate.config['projectKey'] === jiraProjectKey) ?? null;
      },
      mirror: async ({ task, author, body, credentials, credentialsRef }) => {
        await mirrorComment(task, author, body, credentials, credentialsRef);
      },
    },
  },
};
