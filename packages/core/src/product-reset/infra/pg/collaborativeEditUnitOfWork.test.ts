import { describe, expect, it } from 'vitest';
import { sameJson } from './collaborativeEditUnitOfWork.js';

describe('CollaborativeEdit PostgreSQL idempotency comparison', () => {
  it('treats reordered JSON object keys as the same payload', () => {
    expect(sameJson(
      { patch: { summary: 'Refined', labels: ['ready'] }, jiraIssue: { issueId: '100' } },
      { jiraIssue: { issueId: '100' }, patch: { labels: ['ready'], summary: 'Refined' } },
    )).toBe(true);
  });

  it('still distinguishes changed values and array ordering', () => {
    expect(sameJson({ labels: ['a', 'b'] }, { labels: ['b', 'a'] })).toBe(false);
    expect(sameJson({ summary: 'one' }, { summary: 'two' })).toBe(false);
  });
});
