import type {
  JiraAdfDocument,
  JiraAdfNodeType,
  JiraIssueFields,
  JsonValue,
} from '@agentboard/contracts';

export function adfToText(document: JiraAdfDocument | null | undefined): string {
  if (!document) return '';
  return document.content.map(adfNodeToText).join('').replace(/\n{3,}/g, '\n\n').trim();
}

function adfNodeToText(node: JiraAdfNodeType): string {
  const children = node.content?.map(adfNodeToText).join('') ?? '';
  if (node.type === 'hardBreak' || node.type === 'paragraph' || node.type === 'heading' || node.type === 'listItem') {
    return `${node.text ?? ''}${children}\n`;
  }
  if (node.type === 'blockquote' || node.type === 'codeBlock') {
    return `${node.text ?? ''}${children}\n`;
  }
  return `${node.text ?? ''}${children}`;
}

export function formatJsonValue(value: JsonValue | undefined): string {
  if (value === undefined) return '—';
  if (typeof value === 'string') return value;
  if (value === null) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return stableJsonStringify(value);
}

function stableJsonStringify(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(stableJsonStringify).join(', ')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => `${JSON.stringify(key)}: ${stableJsonStringify(child)}`);
    return `{${entries.join(', ')}}`;
  }
  if (typeof value === 'string') return JSON.stringify(value);
  return JSON.stringify(value);
}

export function formatJiraFields(fields: JiraIssueFields | undefined): {
  summary: string;
  description: string;
  labels: string;
  customFields: string;
} {
  return {
    summary: fields?.summary ?? '—',
    description: fields ? adfToText(fields.description) || '—' : '—',
    labels: fields ? fields.labels.join(', ') || '—' : '—',
    customFields: fields ? formatJsonValue(fields.customFields) : '—',
  };
}

export function safeExternalUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}
