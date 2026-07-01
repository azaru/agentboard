import { createHash } from 'node:crypto';
import type { DesignDecisionStatus, DesignDecisionType } from '@agentboard/core';
import { DECISION_STATUSES, DECISION_TYPES } from '@agentboard/core';
import type { ConfluencePage } from './client.js';
import { confluenceStorageToMarkdown } from './renderers.js';

export type ParsedAdr =
  | {
      ok: true;
      value: {
        key: string;
        status: DesignDecisionStatus;
        decisionType: DesignDecisionType;
        areaKeys: string[];
        context: string;
        decision: string;
        consequences: string;
        constraints: string;
        supersedesKey: string | null;
        contentHash: string;
      };
    }
  | { ok: false; errors: string[]; metadata: Record<string, string> };

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(item => typeof item === 'string' ? item.trim() : '').filter(Boolean);
  }
  if (typeof value === 'string') {
    return value.split(',').map(item => item.trim()).filter(Boolean);
  }
  return [];
}

export function normalizeSpaces(value: unknown): string[] {
  if (!Array.isArray(value)) return stringArray(value);
  return value
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      const record = asRecord(item);
      return optionalString(record['key']);
    })
    .filter((item): item is string => !!item);
}

export function lowerSet(values: string[]): Set<string> {
  return new Set(values.map(value => value.toLowerCase()));
}

export function hasAnyLabel(pageLabelSet: Set<string>, configuredLabels: Set<string>): boolean {
  return configuredLabels.size === 0 || [...configuredLabels].some(label => pageLabelSet.has(label));
}

export function parseDecisionSyncConfig(config: Record<string, unknown>): { enabled: boolean; labels: string[] } {
  const decisionSync = asRecord(config['decisionSync']);
  const labels = stringArray(decisionSync['labels']);
  return {
    enabled: decisionSync['enabled'] === true,
    labels: labels.length > 0 ? labels : ['agentboard-adr'],
  };
}

export function pageLabels(page: ConfluencePage): string[] {
  return (page.labels?.results ?? [])
    .map(label => label.name)
    .filter((name): name is string => typeof name === 'string' && name.trim().length > 0);
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function stripTags(value: string): string {
  return decodeEntities(value.replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').trim();
}

function normalizeMetadataLabel(value: string): string {
  return value
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function metadataPairsFromTable(storage: string): Record<string, string> {
  const pairs: Record<string, string> = {};
  for (const rowMatch of storage.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...rowMatch[1]!.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)]
      .map(match => stripTags(match[1] ?? ''))
      .filter(Boolean);
    if (cells.length >= 2) pairs[normalizeMetadataLabel(cells[0]!)] = cells[1]!;
  }
  return pairs;
}

function metadataPairsFromMarkdown(markdown: string): Record<string, string> {
  const pairs: Record<string, string> = {};
  for (const line of markdown.split(/\r?\n/)) {
    const match = /^\s*(?:[-*]\s*)?[*_]*([^:]+?)[*_]*\s*:\s*(.+)\s*$/.exec(line);
    if (!match) continue;
    pairs[normalizeMetadataLabel(match[1]!)] = match[2]!.trim();
  }
  return pairs;
}

function firstMetadataValue(
  metadata: Record<string, string>,
  labels: string[]
): string | undefined {
  for (const label of labels) {
    const found = metadata[normalizeMetadataLabel(label)];
    if (found?.trim()) return found.trim();
  }
  return undefined;
}

function csvList(value: string | undefined): string[] {
  return [...new Set((value ?? '')
    .split(/[,;\n]+/)
    .map(item => item.trim())
    .filter(Boolean))];
}

function parseSections(markdown: string): Record<'context' | 'decision' | 'consequences' | 'constraints', string> {
  const sections = {
    context: '',
    decision: '',
    consequences: '',
    constraints: '',
  };
  let current: keyof typeof sections | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^#{1,3}\s+(.+?)\s*$/.exec(line.trim());
    if (heading) {
      const name = heading[1]!.toLowerCase().trim();
      current =
        name === 'context' ? 'context' :
        name === 'decision' ? 'decision' :
        name === 'consequences' ? 'consequences' :
        name === 'constraints' ? 'constraints' :
        null;
      continue;
    }
    if (current) sections[current] += `${line}\n`;
  }
  return {
    context: sections.context.trim(),
    decision: sections.decision.trim(),
    consequences: sections.consequences.trim(),
    constraints: sections.constraints.trim(),
  };
}

function parseDecisionStatus(value: string | undefined): DesignDecisionStatus | undefined {
  const normalized = value?.trim().toLowerCase();
  return DECISION_STATUSES.includes(normalized as DesignDecisionStatus)
    ? normalized as DesignDecisionStatus
    : undefined;
}

function parseDecisionType(value: string | undefined): DesignDecisionType | undefined {
  const normalized = value?.trim().toLowerCase();
  return DECISION_TYPES.includes(normalized as DesignDecisionType)
    ? normalized as DesignDecisionType
    : undefined;
}

function contentHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function parseConfluenceAdr(storage: string): ParsedAdr {
  const markdown = confluenceStorageToMarkdown(storage);
  const metadata = {
    ...metadataPairsFromMarkdown(markdown),
    ...metadataPairsFromTable(storage),
  };
  const key = firstMetadataValue(metadata, ['Key']);
  const status = parseDecisionStatus(firstMetadataValue(metadata, ['Status']));
  const decisionType = parseDecisionType(firstMetadataValue(metadata, ['Decision type', 'Type']));
  const areaKeys = csvList(firstMetadataValue(metadata, ['Areas', 'Area keys']));
  const errors: string[] = [];
  if (!key) errors.push('Key is required');
  if (!status) errors.push(`Status must be one of ${DECISION_STATUSES.join(', ')}`);
  if (!decisionType) errors.push(`Decision type must be one of ${DECISION_TYPES.join(', ')}`);
  if (areaKeys.length === 0) errors.push('Areas is required');
  if (errors.length > 0) return { ok: false, errors, metadata };

  const sections = parseSections(markdown);
  const supersedesKey = firstMetadataValue(metadata, ['Supersedes', 'Supersedes key']) ?? null;
  const value = {
    key: key!,
    status: status!,
    decisionType: decisionType!,
    areaKeys,
    ...sections,
    supersedesKey,
  };
  return {
    ok: true,
    value: {
      ...value,
      contentHash: contentHash({ ...value, markdown }),
    },
  };
}
