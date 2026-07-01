import type { ContextEvidence } from '@agentboard/core';

export type GitHubPrRationaleLevel = 'off' | 'links-only' | 'summary';

function rationaleLevel(config: Record<string, unknown>): GitHubPrRationaleLevel {
  const value = config['rationaleLevel'] ?? config['prRationaleLevel'] ?? config['rationale_level'];
  return value === 'links-only' || value === 'summary' ? value : 'off';
}

function rationaleLimit(config: Record<string, unknown>): number {
  if (typeof config['rationaleLimit'] !== 'number') return 5;
  return Math.min(Math.max(config['rationaleLimit'], 1), 10);
}

export function renderGitHubPullRequestRationale(
  config: Record<string, unknown>,
  evidence: ContextEvidence[]
): string {
  const level = rationaleLevel(config);
  if (level === 'off' || evidence.length === 0) return '';

  const lines = ['', '## Context and rationale', ''];
  for (const item of evidence.slice(0, rationaleLimit(config))) {
    const label = item.url ? `[${item.title}](${item.url})` : item.title;
    const score = item.score !== undefined ? ` score:${item.score}` : '';
    lines.push(`- ${label} (${item.kind}/${item.sourceKey}${score})`);
    if (level === 'summary') {
      const summary = item.content.replace(/\s+/g, ' ').trim().slice(0, 240);
      if (summary) lines.push(`  ${summary}${item.content.length > 240 ? '...' : ''}`);
    }
  }

  return lines.join('\n');
}

export function renderGitHubPullRequestBody(input: {
  taskKey: string;
  headBranch: string;
  headSha: string;
  config: Record<string, unknown>;
  evidence?: ContextEvidence[];
}): string {
  return [
    `Opened by AgentBoard for task ${input.taskKey}.`,
    '',
    `Head \`${input.headBranch}\` (${input.headSha}).`,
    renderGitHubPullRequestRationale(input.config, input.evidence ?? []),
  ].filter(Boolean).join('\n');
}
