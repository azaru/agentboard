import type { TaskMetadataAutomation } from '@agentboard/core';
import type { AdfNode, JiraIssue, JiraIssueComment } from './client.js';

export const JIRA_AUTO_IMPLEMENT_LABEL = 'agentboard:auto-implement';
export const JIRA_AUTO_IMPLEMENT_LABEL_ALIAS = 'agentboard-auto-implement';
const JIRA_AUTO_IMPLEMENT_LABELS = new Set([
  JIRA_AUTO_IMPLEMENT_LABEL,
  JIRA_AUTO_IMPLEMENT_LABEL_ALIAS,
]);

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
      labels?: string[];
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
  metadata?: {
    automation: TaskMetadataAutomation;
  };
}

export interface NormalizedJiraComment {
  author: string;
  body: string;
  echo: boolean;
  externalCommentId?: string;
}

export function normalizeJiraSyncComment(comment: JiraIssueComment): NormalizedJiraComment {
  const commentBody = jiraText(comment.body);
  return {
    author: comment.author?.displayName ?? 'unknown',
    body: commentBody,
    echo: commentBody.startsWith('[agentboard]'),
    externalCommentId: comment.id != null ? String(comment.id) : undefined,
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
  const metadata = automationMetadataFromLabels(body.issue?.fields?.labels);
  return {
    key: issueKey,
    projectKey: body.issue?.fields?.project?.key,
    title: body.issue?.fields?.summary ?? issueKey ?? 'Untitled',
    description: jiraText(body.issue?.fields?.description),
    statusName: body.issue?.fields?.status?.name ?? '',
    ...(metadata ? { metadata } : {}),
  };
}

export function normalizeJiraIssueFromSync(issue: JiraIssue): NormalizedJiraIssue {
  const issueKey = issue.key;
  const metadata = automationMetadataFromLabels(issue.fields?.labels);
  return {
    key: issueKey,
    title: issue.fields?.summary ?? issueKey ?? 'Untitled',
    description: jiraText(issue.fields?.description),
    statusName: issue.fields?.status?.name ?? '',
    ...(metadata ? { metadata } : {}),
  };
}

export function normalizeJiraStatusChange(body: JiraWebhookBody): string | undefined {
  return (body.changelog?.items ?? []).find((item) => item.field === 'status')?.toString;
}

export function normalizeJiraComment(body: JiraWebhookBody): NormalizedJiraComment {
  return normalizeJiraSyncComment({
    id: body.comment?.id,
    author: body.comment?.author,
    body: body.comment?.body,
  });
}

function automationMetadataFromLabels(labels: unknown): NormalizedJiraIssue['metadata'] | undefined {
  if (!Array.isArray(labels)) return undefined;
  const autoImplementLabel = labels.find((label) =>
    typeof label === 'string' && JIRA_AUTO_IMPLEMENT_LABELS.has(label.trim())
  );
  if (typeof autoImplementLabel !== 'string') return undefined;
  return {
    automation: {
      autoImplement: true,
      source: {
        provider: 'jira',
        kind: 'label',
        value: autoImplementLabel.trim(),
      },
    },
  };
}
