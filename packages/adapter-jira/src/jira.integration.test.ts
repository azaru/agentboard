import { describe, expect, it } from 'vitest';
import { normalizeAtlassianBaseUrl } from '@agentboard/adapter-kit';
import {
  computeJiraIssueSnapshotHash,
  readJiraIssueSnapshot,
} from './productReset.js';

interface JiraIntegrationConfig {
  locator: {
    provider: 'jira';
    siteUrl: string;
    projectKey: string;
    issueKey: string;
    issueId?: string;
  };
  credentials: {
    baseUrl: string;
    email: string;
    apiToken: string;
  };
}

const config = readConfig();

describe.skipIf(config === null)('Jira Product Reset integration', () => {
  it('reads a canonical Jira issue snapshot without mutating Jira', async () => {
    const result = await readJiraIssueSnapshot(config!);

    expect(result.identity).toMatchObject({
      provider: 'jira',
      siteUrl: normalizeAtlassianBaseUrl(config!.locator.siteUrl),
      projectKey: config!.locator.projectKey,
      issueKey: config!.locator.issueKey,
    });
    expect(result.fields.summary).toEqual(expect.any(String));
    expect(result.revision.hash).toBe(computeJiraIssueSnapshotHash(result));
    expect(result.revision.hash).toMatch(/^sha256:/);
  });
});

function readConfig(): JiraIntegrationConfig | null {
  const baseUrl = process.env['JIRA_BASE_URL']?.trim();
  const email = process.env['JIRA_EMAIL']?.trim();
  const apiToken = process.env['JIRA_API_TOKEN']?.trim();
  const issueKey = process.env['JIRA_ISSUE_KEY']?.trim();
  if (!baseUrl || !email || !apiToken || !issueKey) return null;

  const projectKey = process.env['JIRA_PROJECT_KEY']?.trim() ?? issueKey.split('-')[0];
  if (!projectKey) return null;

  const issueId = process.env['JIRA_ISSUE_ID']?.trim();
  return {
    locator: {
      provider: 'jira',
      siteUrl: baseUrl,
      projectKey,
      issueKey,
      ...(issueId ? { issueId } : {}),
    },
    credentials: { baseUrl, email, apiToken },
  };
}
