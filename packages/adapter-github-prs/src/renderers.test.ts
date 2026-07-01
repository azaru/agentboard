import { describe, expect, it } from 'vitest';
import { renderGitHubPullRequestBody, renderGitHubPullRequestRationale } from './renderers.js';

describe('renderGitHubPullRequestBody', () => {
  it('renders the base PR body without context rationale by default', () => {
    const body = renderGitHubPullRequestBody({
      taskKey: 'SOFT-12',
      headBranch: 'agentboard/SOFT-12-550e8400',
      headSha: 'abc1234',
      config: { repository: 'acme/api' },
      evidence: [evidence()],
    });

    expect(body).toContain('Opened by AgentBoard for task SOFT-12.');
    expect(body).toContain('Head `agentboard/SOFT-12-550e8400` (abc1234).');
    expect(body).not.toContain('Context and rationale');
  });
});

describe('renderGitHubPullRequestRationale', () => {
  it('renders links-only rationale without evidence content', () => {
    const rationale = renderGitHubPullRequestRationale(
      { rationaleLevel: 'links-only' },
      [evidence({ url: 'https://docs.local/private', content: 'sensitive full content' })]
    );

    expect(rationale).toContain('## Context and rationale');
    expect(rationale).toContain('[ADR-1](https://docs.local/private)');
    expect(rationale).not.toContain('sensitive full content');
  });

  it('renders truncated summary rationale when enabled', () => {
    const rationale = renderGitHubPullRequestRationale(
      { rationaleLevel: 'summary' },
      [evidence({ content: 'x'.repeat(400) })]
    );

    expect(rationale).toContain('## Context and rationale');
    expect(rationale).toContain(`${'x'.repeat(240)}...`);
    expect(rationale).not.toContain('x'.repeat(300));
  });
});

function evidence(overrides: Partial<import('@agentboard/core').ContextEvidence> = {}): import('@agentboard/core').ContextEvidence {
  return {
    sourceKey: 'project.decisions',
    provider: 'agentboard-context',
    kind: 'decision',
    id: 'adr-1',
    title: 'ADR-1',
    content: 'Use existing auth pattern.',
    score: 0.9,
    ...overrides,
  };
}
