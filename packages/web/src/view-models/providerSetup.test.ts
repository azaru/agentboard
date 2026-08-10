import { describe, expect, it } from 'vitest';
import {
  buildConfluenceIntegrationPayload,
  buildGitHubIntegrationPayload,
  buildJiraIntegrationPayload,
  parseConfluencePageSelections,
} from './providerSetup.js';

describe('provider setup payload builders', () => {
  it('builds Jira credentials separately from deterministic site and project config', () => {
    expect(buildJiraIntegrationPayload({
      name: '  Product Jira ',
      baseUrl: ' https://acme.atlassian.net/jira/ ',
      email: ' owner@example.test ',
      apiToken: ' jira-secret ',
      projectKey: ' APP ',
    })).toEqual({
      provider: 'jira',
      name: 'Product Jira',
      config: {
        siteUrl: 'https://acme.atlassian.net/jira/',
        projectKey: 'APP',
      },
      credentials: {
        baseUrl: 'https://acme.atlassian.net/jira/',
        email: 'owner@example.test',
        apiToken: 'jira-secret',
      },
    });
  });

  it('builds Confluence read-through selections from ids and page URLs', () => {
    expect(buildConfluenceIntegrationPayload({
      name: '',
      baseUrl: 'https://acme.atlassian.net/wiki/',
      email: 'owner@example.test',
      apiToken: 'confluence-secret',
      pageSelections: [
        'https://acme.atlassian.net/wiki/spaces/ENG/pages/12345/Runbook',
        '67890',
      ].join('\n'),
    })).toEqual({
      provider: 'confluence',
      name: 'Confluence',
      config: {
        siteUrl: 'https://acme.atlassian.net/wiki/',
        readThroughPages: [
          {
            pageId: '12345',
            pageUrl: 'https://acme.atlassian.net/wiki/spaces/ENG/pages/12345/Runbook',
          },
          { pageId: '67890' },
        ],
      },
      credentials: {
        baseUrl: 'https://acme.atlassian.net/wiki/',
        email: 'owner@example.test',
        apiToken: 'confluence-secret',
      },
    });
  });

  it('deduplicates repeated Confluence page entries by page id', () => {
    expect(parseConfluencePageSelections([
      '12345',
      'https://acme.atlassian.net/wiki/pages/12345/Runbook',
      '67890',
    ].join('\n'))).toEqual([
      { pageId: '12345' },
      { pageId: '67890' },
    ]);
  });

  it('rejects Confluence entries that cannot be read through', () => {
    expect(() => parseConfluencePageSelections('https://acme.atlassian.net/wiki/display/ENG/Runbook'))
      .toThrow('does not contain a /pages/<numeric-id> path');
    expect(() => parseConfluencePageSelections('http://acme.atlassian.net/wiki/pages/12345/Runbook'))
      .toThrow('must use HTTPS');
  });

  it('builds an account-level GitHub connection and keeps token in credentials', () => {
    expect(buildGitHubIntegrationPayload({
      name: '  GitHub PRs ',
      token: ' github-secret ',
      apiBaseUrl: ' https://api.github.com/ ',
    })).toEqual({
      provider: 'github_prs',
      name: 'GitHub PRs',
      config: {},
      credentials: {
        token: 'github-secret',
        apiBaseUrl: 'https://api.github.com/',
      },
    });

    expect(buildGitHubIntegrationPayload({
      name: '',
      token: 'github-secret',
      apiBaseUrl: '',
    })).toMatchObject({ config: {}, credentials: { token: 'github-secret' } });
  });

  it('requires the fields needed by each provider contract', () => {
    expect(() => buildJiraIntegrationPayload({
      name: '', baseUrl: '', email: 'owner@example.test', apiToken: 'secret', projectKey: 'APP',
    })).toThrow('Jira site URL is required');
    expect(() => buildConfluenceIntegrationPayload({
      name: '', baseUrl: 'https://acme.atlassian.net', email: 'owner@example.test', apiToken: 'secret', pageSelections: '',
    })).toThrow('At least one Confluence page URL or page ID is required');
    expect(() => buildGitHubIntegrationPayload({
      name: '', token: '', apiBaseUrl: '',
    })).toThrow('GitHub token is required');
  });
});
