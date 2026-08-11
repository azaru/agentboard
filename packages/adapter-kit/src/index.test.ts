import { describe, expect, it } from 'vitest';
import {
  basicAuthHeader,
  basicJsonHeaders,
  credentialString,
  normalizeAtlassianBaseUrl,
} from './index.js';

describe('adapter-kit helpers', () => {
  it('reads trimmed credential strings', () => {
    expect(credentialString({ baseUrl: ' https://example.test ' }, 'baseUrl')).toBe('https://example.test');
    expect(credentialString({ baseUrl: '   ' }, 'baseUrl')).toBeUndefined();
  });

  it('normalizes Atlassian cloud URLs to the site origin', () => {
    expect(normalizeAtlassianBaseUrl('https://team.atlassian.net/jira/')).toBe('https://team.atlassian.net');
    expect(normalizeAtlassianBaseUrl('https://team.atlassian.net/wiki')).toBe('https://team.atlassian.net');
  });

  it('keeps non-cloud paths while trimming trailing slashes', () => {
    expect(normalizeAtlassianBaseUrl('https://jira.example.test/root/path/')).toBe('https://jira.example.test/root/path');
    expect(normalizeAtlassianBaseUrl('not-a-url///')).toBe('not-a-url');
  });

  it('builds basic auth headers with json defaults', () => {
    expect(basicAuthHeader('agent@example.test', 'token')).toBe('Basic YWdlbnRAZXhhbXBsZS50ZXN0OnRva2Vu');
    expect(basicJsonHeaders('agent@example.test', 'token', { 'Content-Type': 'application/json' })).toEqual({
      Authorization: 'Basic YWdlbnRAZXhhbXBsZS50ZXN0OnRva2Vu',
      Accept: 'application/json',
      'Content-Type': 'application/json',
    });
  });

});
