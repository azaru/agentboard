import { createHash } from 'node:crypto';
import type { AgentProfileSnapshot, ContextEvidence } from './types.js';

export type ContextDiscardReason =
  | 'duplicate_identity'
  | 'duplicate_content'
  | 'budget_exceeded';

export interface ContextEvidenceDiscard {
  reason: ContextDiscardReason;
  identity: string;
  duplicateOf?: string;
  title: string;
  sourceKey: string;
  kind: ContextEvidence['kind'];
  rawScore: number | null;
  normalizedScore: number;
  estimatedTokens: number;
}

export interface ContextEvidenceSelection {
  evidence: ContextEvidence[];
  discarded: ContextEvidenceDiscard[];
  budgetTokens: number | null;
  estimatedTokens: number;
  charsPerToken: number;
}

const DEFAULT_CHARS_PER_TOKEN = 4;
const DEFAULT_KIND_SCORES: Record<ContextEvidence['kind'], number> = {
  documentation: 0.7,
  decision: 0.8,
  task: 0.6,
  repo: 0.55,
  issue: 0.55,
  pull_request: 0.55,
  artifact: 0.5,
  other: 0.4,
};

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function numberConfig(config: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = config[key];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function rawScoreForEvidence(evidence: ContextEvidence): number | null {
  if (typeof evidence.rawScore === 'number' && Number.isFinite(evidence.rawScore)) return evidence.rawScore;
  if (typeof evidence.score === 'number' && Number.isFinite(evidence.score)) return evidence.score;
  return null;
}

function normalizeScore(evidence: ContextEvidence): {
  rawScore: number | null;
  normalizedScore: number;
  reasons: string[];
} {
  const rawScore = rawScoreForEvidence(evidence);
  if (rawScore !== null) {
    return {
      rawScore,
      normalizedScore: clampScore(rawScore),
      reasons: ['raw_score_clamped_0_1'],
    };
  }
  return {
    rawScore,
    normalizedScore: DEFAULT_KIND_SCORES[evidence.kind] ?? DEFAULT_KIND_SCORES.other,
    reasons: [`default_kind_score:${evidence.kind}`],
  };
}

function normalizedContentHash(evidence: ContextEvidence): string {
  const normalized = [
    evidence.content,
  ].join('\n').toLowerCase().replace(/\s+/g, ' ').trim();
  return createHash('sha256').update(normalized).digest('hex');
}

function evidenceIdentity(evidence: ContextEvidence): string {
  if (evidence.id) return `${evidence.kind}:${evidence.id}`;
  if (evidence.url) return `${evidence.kind}:url:${evidence.url}`;
  return contentIdentity(evidence);
}

function contentIdentity(evidence: ContextEvidence): string {
  return `${evidence.kind}:hash:${normalizedContentHash(evidence)}`;
}

function estimateEvidenceTokens(evidence: ContextEvidence, charsPerToken: number): number {
  const details = [
    evidence.title,
    evidence.sourceKey,
    evidence.provider,
    evidence.kind,
    evidence.url ?? '',
    JSON.stringify(evidence.metadata ?? {}),
    evidence.content,
  ].join('\n');
  return Math.max(1, Math.ceil(details.length / charsPerToken));
}

function sortEvidence(a: ScoredEvidence, b: ScoredEvidence): number {
  return b.normalizedScore - a.normalizedScore
    || a.evidence.kind.localeCompare(b.evidence.kind)
    || a.evidence.sourceKey.localeCompare(b.evidence.sourceKey)
    || a.evidence.title.localeCompare(b.evidence.title)
    || a.identity.localeCompare(b.identity);
}

type ScoredEvidence = {
  evidence: ContextEvidence;
  identity: string;
  rawScore: number | null;
  normalizedScore: number;
  scoreReasons: string[];
  estimatedTokens: number;
};

function scoreEvidence(evidence: ContextEvidence, charsPerToken: number): ScoredEvidence {
  const score = normalizeScore(evidence);
  const scoreReasons = [...score.reasons, ...(evidence.scoreReasons ?? [])];
  const estimatedTokens = estimateEvidenceTokens(evidence, charsPerToken);
  return {
    evidence: {
      ...evidence,
      score: score.normalizedScore,
      ...(score.rawScore !== null ? { rawScore: score.rawScore } : {}),
      normalizedScore: score.normalizedScore,
      scoreReasons,
      metadata: {
        ...(evidence.metadata ?? {}),
        contextScoring: {
          rawScore: score.rawScore,
          normalizedScore: score.normalizedScore,
          reasons: scoreReasons,
          identity: evidenceIdentity(evidence),
          estimatedTokens,
        },
      },
    },
    identity: evidenceIdentity(evidence),
    rawScore: score.rawScore,
    normalizedScore: score.normalizedScore,
    scoreReasons,
    estimatedTokens,
  };
}

function discard(
  scored: ScoredEvidence,
  reason: ContextDiscardReason,
  duplicateOf?: string
): ContextEvidenceDiscard {
  return {
    reason,
    identity: scored.identity,
    ...(duplicateOf ? { duplicateOf } : {}),
    title: scored.evidence.title,
    sourceKey: scored.evidence.sourceKey,
    kind: scored.evidence.kind,
    rawScore: scored.rawScore,
    normalizedScore: scored.normalizedScore,
    estimatedTokens: scored.estimatedTokens,
  };
}

export function contextBudgetFromAgentProfile(agentProfileSnapshot: unknown): {
  budgetTokens: number | null;
  charsPerToken: number;
} {
  const profile = asRecord(agentProfileSnapshot);
  const modelConfig = asRecord(profile['modelConfig']);
  const budgetTokens = numberConfig(modelConfig, ['contextBudgetTokens', 'context_budget_tokens'])
    ?? numberConfig(profile, ['contextBudgetTokens', 'context_budget_tokens']);
  const charsPerToken = numberConfig(modelConfig, ['contextCharsPerToken', 'context_chars_per_token'])
    ?? DEFAULT_CHARS_PER_TOKEN;
  return {
    budgetTokens: budgetTokens ? Math.floor(budgetTokens) : null,
    charsPerToken,
  };
}

export function selectContextEvidence(input: {
  evidence: ContextEvidence[];
  agentProfileSnapshot?: AgentProfileSnapshot | Record<string, unknown> | unknown;
}): ContextEvidenceSelection {
  const { budgetTokens, charsPerToken } = contextBudgetFromAgentProfile(input.agentProfileSnapshot);
  const scored = input.evidence.map(item => scoreEvidence(item, charsPerToken)).sort(sortEvidence);
  const byIdentity = new Map<string, ScoredEvidence>();
  const byContent = new Map<string, ScoredEvidence>();
  const discarded: ContextEvidenceDiscard[] = [];

  for (const item of scored) {
    const duplicateIdentity = byIdentity.get(item.identity);
    if (duplicateIdentity) {
      discarded.push(discard(item, 'duplicate_identity', duplicateIdentity.identity));
      continue;
    }
    const contentKey = contentIdentity(item.evidence);
    const duplicateContent = byContent.get(contentKey);
    if (duplicateContent) {
      discarded.push(discard(item, 'duplicate_content', duplicateContent.identity));
      continue;
    }
    byIdentity.set(item.identity, item);
    byContent.set(contentKey, item);
  }

  const ordered = [...byIdentity.values()].sort(sortEvidence);
  const selected: ScoredEvidence[] = [];
  let estimatedTokens = 0;

  for (const item of ordered) {
    if (budgetTokens !== null && estimatedTokens + item.estimatedTokens > budgetTokens) {
      discarded.push(discard(item, 'budget_exceeded'));
      continue;
    }
    selected.push(item);
    estimatedTokens += item.estimatedTokens;
  }

  return {
    evidence: selected.map(item => item.evidence),
    discarded,
    budgetTokens,
    estimatedTokens,
    charsPerToken,
  };
}
