import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfluenceReadThroughDocumentSchema } from '@agentboard/contracts';
import {
  ConfluenceReadError,
  readConfluencePage,
  readConfluencePages,
} from './productReset.js';

const credentials = {
  baseUrl: 'https://acme.atlassian.net/wiki/',
  email: 'runner@example.test',
  apiToken: 'secret-token',
};

describe('Confluence product-reset read-through capability', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('normalizes the configured Atlassian URL, reads storage, and returns the canonical DTO', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({
      id: 'page-1',
      title: 'Payments runbook',
      version: { number: 7 },
      body: { storage: { value: '<h1>Payments</h1><p>Must be idempotent.</p>' } },
      _links: { webui: '/spaces/ENG/pages/page-1/Payments-runbook' },
    }));

    const result = await readConfluencePage({
      credentials,
      pageId: 'page-1',
      pageUrl: 'https://acme.atlassian.net/wiki/spaces/ENG/pages/page-1/Configured-title',
    });

    expect(() => ConfluenceReadThroughDocumentSchema.parse(result)).not.toThrow();
    expect(result).toEqual({
      reference: {
        kind: 'confluence',
        pageId: 'page-1',
        pageVersion: '7',
        pageUrl: 'https://acme.atlassian.net/wiki/spaces/ENG/pages/page-1/Payments-runbook',
      },
      title: 'Payments runbook',
      body: '# Payments\n\nMust be idempotent.',
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'https://acme.atlassian.net/wiki/api/v2/pages/page-1?body-format=storage&include-version=true',
    );
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ method: 'GET' }));
    expect(fetchMock.mock.calls[0]?.[1]).not.toEqual(expect.objectContaining({ method: 'POST' }));
  });

  it('maps an Atlas document response to readable text when storage is absent', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({
      id: 'page-2',
      title: 'API contract',
      version: { number: 3 },
      body: {
        atlas_doc_format: {
          value: JSON.stringify({
            version: 1,
            type: 'doc',
            content: [
              { type: 'heading', content: [{ type: 'text', text: 'API' }] },
              { type: 'paragraph', content: [{ type: 'text', text: 'The endpoint is read-only.' }] },
            ],
          }),
        },
      },
      _links: { webui: '/wiki/spaces/ENG/pages/page-2' },
    }));

    const result = await readConfluencePage({ credentials, pageId: 'page-2' });

    expect(result.body).toBe('API\nThe endpoint is read-only.');
  });

  it('maps plaintext/view bodies without exposing provider envelopes', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({
      id: 'page-3',
      version: { number: 1 },
      body: { plaintext: { value: 'Plain text from Confluence' } },
      _links: { webui: '/spaces/ENG/pages/page-3' },
    }));

    const result = await readConfluencePage({ credentials, pageId: 'page-3' });

    expect(result).toMatchObject({
      title: 'page-3',
      body: 'Plain text from Confluence',
    });
    expect(result).not.toHaveProperty('body.storage');
  });

  it('reads selected pages sequentially and rejects duplicate or oversized selections', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({
      id: 'page-1',
      title: 'One',
      version: { number: 1 },
      body: { plaintext: { value: 'one' } },
      _links: { webui: '/spaces/ENG/pages/page-1' },
    }));

    await expect(readConfluencePages({
      credentials,
      pages: [{ pageId: 'page-1' }, { pageId: 'page-1' }],
    })).rejects.toMatchObject({ kind: 'invalid' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await expect(readConfluencePages({
      credentials,
      pages: Array.from({ length: 101 }, (_, index) => ({ pageId: `page-${index}` })),
    })).rejects.toMatchObject({ kind: 'invalid' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects a selected URL outside the configured integration before any request', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    await expect(readConfluencePage({
      credentials,
      pageId: 'page-1',
      pageUrl: 'https://evil.example.test/wiki/pages/page-1',
    })).rejects.toMatchObject({
      name: 'ConfluenceReadError',
      kind: 'forbidden',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [404, 'not_found'],
    [401, 'forbidden'],
    [403, 'forbidden'],
    [429, 'retryable'],
    [503, 'retryable'],
  ] as const)('classifies provider HTTP %s as %s', async (status, kind) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status }));

    await expect(readConfluencePage({ credentials, pageId: 'page-1' })).rejects.toMatchObject({
      name: 'ConfluenceReadError',
      kind,
      status,
    });
  });

  it('classifies network and malformed payload failures without mutating Confluence', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new Error('request failed https://acme.atlassian.net/?apiToken=super-secret-token'),
    );
    const networkError = await readConfluencePage({ credentials, pageId: 'page-1' }).catch(error => error);
    expect(networkError).toBeInstanceOf(Error);
    expect(networkError).toMatchObject({
      kind: 'retryable',
    });
    expect((networkError as Error).message).not.toContain('super-secret-token');
    expect(fetchMock.mock.calls[0]?.[1]).toEqual(expect.objectContaining({ method: 'GET' }));

    fetchMock.mockRestore();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>', { status: 200 }));
    await expect(readConfluencePage({ credentials, pageId: 'page-1' })).rejects.toMatchObject({
      kind: 'invalid',
    });
  });

  it('rejects provider identity mismatches and invalid page versions', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({
      id: 'other-page',
      version: { number: 1 },
      body: { plaintext: { value: 'body' } },
    }));
    await expect(readConfluencePage({ credentials, pageId: 'page-1' })).rejects.toMatchObject({ kind: 'invalid' });

    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({
      id: 'page-1',
      body: { plaintext: { value: 'body' } },
    }));
    await expect(readConfluencePage({ credentials, pageId: 'page-1' })).rejects.toMatchObject({ kind: 'invalid' });
  });

  it('enforces the contract body limit instead of truncating source content', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({
      id: 'page-large',
      version: { number: 1 },
      body: { plaintext: { value: 'x'.repeat(250_001) } },
    }));

    await expect(readConfluencePage({ credentials, pageId: 'page-large' })).rejects.toMatchObject({
      name: 'ConfluenceReadError',
      kind: 'invalid',
    });
  });
});

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}
