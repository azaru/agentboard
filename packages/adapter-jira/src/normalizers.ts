import type { AdfNode, JiraIssue } from './client.js';

// ---- ADF (Atlassian Document Format) flattening ----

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

export function jiraText(value: AdfNode | string | null | undefined): string {
  if (value == null) return '';
  return typeof value === 'string' ? value : flattenAdf(value);
}

export interface JiraStatusChange {
  field: string;
  toString: string;
}

export interface JiraWebhookBody {
  webhookEvent?: string;
  issue?: {
    id?: string | number;
    key?: string;
    fields?: {
      summary?: string;
      description?: AdfNode | string | null;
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

export interface NormalizedJiraIssue {
  key?: string;
  projectKey?: string;
  title: string;
  description: string;
  statusName: string;
}

export interface NormalizedJiraComment {
  author: string;
  body: string;
  echo: boolean;
  externalCommentId?: string;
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
  // No stable identifier: caller must reject the delivery.
  return null;
}

export function normalizeJiraIssueFromWebhook(body: JiraWebhookBody): NormalizedJiraIssue {
  const issueKey = body.issue?.key;
  return {
    key: issueKey,
    projectKey: body.issue?.fields?.project?.key,
    title: body.issue?.fields?.summary ?? issueKey ?? 'Untitled',
    description: jiraText(body.issue?.fields?.description),
    statusName: body.issue?.fields?.status?.name ?? '',
  };
}

export function normalizeJiraIssueFromSync(issue: JiraIssue): NormalizedJiraIssue {
  const issueKey = issue.key;
  return {
    key: issueKey,
    title: issue.fields?.summary ?? issueKey ?? 'Untitled',
    description: jiraText(issue.fields?.description),
    statusName: issue.fields?.status?.name ?? '',
  };
}

export function normalizeJiraStatusChange(body: JiraWebhookBody): string | undefined {
  return (body.changelog?.items ?? []).find((item) => item.field === 'status')?.toString;
}

export function normalizeJiraComment(body: JiraWebhookBody): NormalizedJiraComment {
  const commentBody = jiraText(body.comment?.body);
  return {
    author: body.comment?.author?.displayName ?? 'unknown',
    body: commentBody,
    echo: commentBody.startsWith('[agentboard]'),
    externalCommentId: body.comment?.id != null ? String(body.comment.id) : undefined,
  };
}
