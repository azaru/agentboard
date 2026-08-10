import { describe, expect, it } from 'vitest';
import type { CollaborativeEditProposal, JiraIssueSnapshot } from '@agentboard/contracts';
import { buildJiraDiff } from './diff.js';

const issue: JiraIssueSnapshot = {
  identity: {
    provider: 'jira',
    siteUrl: 'https://example.atlassian.net',
    projectKey: 'APP',
    issueKey: 'APP-1',
    issueId: '10001',
  },
  revision: { revision: '7', hash: 'hash-7' },
  fields: {
    summary: 'Old summary',
    description: null,
    labels: ['old'],
    customFields: { customfield_10001: 'old' },
  },
};

const proposal: CollaborativeEditProposal = {
  proposalId: 'proposal-1',
  baseRevision: { revision: '7', hash: 'hash-7' },
  patch: {
    summary: 'New summary',
    labels: ['new'],
    customFields: { customfield_10001: 'new' },
  },
  evidence: [],
  createdAt: '2026-08-10T10:00:00.000Z',
};

const noOpProposal: CollaborativeEditProposal = {
  proposalId: 'proposal-no-op',
  baseRevision: { revision: '7', hash: 'hash-7' },
  patch: {
    summary: 'Old summary',
    labels: ['old'],
    customFields: { customfield_10001: 'old' },
  },
  evidence: [],
  createdAt: '2026-08-10T10:00:00.000Z',
};

describe('Jira diff view model', () => {
  it('only exposes the allowed fields present in the patch', () => {
    expect(buildJiraDiff(issue, proposal).map((row) => row.field)).toEqual([
      'summary',
      'labels',
      'customFields',
    ]);
    expect(buildJiraDiff(issue, proposal)[0]).toMatchObject({
      before: 'Old summary',
      after: 'New summary',
      changed: true,
    });
  });

  it('marks a field unchanged when a proposal is a no-op for that field', () => {
    const rows = buildJiraDiff(issue, noOpProposal);
    expect(rows.every((row) => !row.changed)).toBe(true);
    expect(rows.map((row) => [row.field, row.before, row.after])).toEqual([
      ['summary', 'Old summary', 'Old summary'],
      ['labels', 'old', 'old'],
      ['customFields', '{"customfield_10001": "old"}', '{"customfield_10001": "old"}'],
    ]);
  });
});
