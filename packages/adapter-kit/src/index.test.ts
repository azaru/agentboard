import { describe, expect, it } from 'vitest';
import {
  asRecord,
  basicAuthHeader,
  basicJsonHeaders,
  credentialString,
  normalizeAtlassianBaseUrl,
  optionalString,
  readStateMap,
} from './index.js';

describe('adapter-kit helpers', () => {
  it('turns plain objects into records and drops arrays/null', () => {
    expect(asRecord({ ok: true })).toEqual({ ok: true });
    expect(asRecord(['nope'])).toEqual({});
    expect(asRecord(null)).toEqual({});
  });

  it('trims strings and ignores blanks', () => {
    expect(optionalString('  value  ')).toBe('value');
    expect(optionalString('   ')).toBeUndefined();
    expect(optionalString(42)).toBeUndefined();
  });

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

  it('reads canonical state maps before provider aliases', () => {
    expect(readStateMap({
      stateMap: { Open: 'ready' },
      statusMap: { Open: 'provider-alias' },
    }, ['statusMap'])).toEqual({ Open: 'ready' });
  });

  it('reads provider-specific state map aliases', () => {
    expect(readStateMap({
      listMap: { Inbox: 'intake' },
    }, ['statusMap', 'listMap'])).toEqual({ Inbox: 'intake' });
  });
});
