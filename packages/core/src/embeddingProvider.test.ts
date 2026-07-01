import { describe, expect, it, vi } from 'vitest';
import {
  EmbeddingProviderError,
  createEmbeddingProviderFromEnv,
  createOpenAICompatibleEmbeddingProvider,
} from './infra.js';

describe('embedding provider', () => {
  it('is disabled when env config is absent', () => {
    expect(createEmbeddingProviderFromEnv({})).toBeNull();
  });

  it('calls an OpenAI-compatible embeddings endpoint and validates dimensions', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      data: [{ embedding: [0.1, 0.2, 0.3] }],
    }), { status: 200 })) as unknown as typeof fetch;
    const provider = createOpenAICompatibleEmbeddingProvider({
      baseUrl: 'https://embeddings.local/v1',
      apiKey: 'secret',
      model: 'local-model',
      dimensions: 3,
      fetchImpl,
    });

    const embeddings = await provider.embed({ texts: ['semantic memory'] });

    expect(embeddings).toEqual([[0.1, 0.2, 0.3]]);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://embeddings.local/v1/embeddings',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          authorization: 'Bearer secret',
        }),
        body: JSON.stringify({ model: 'local-model', input: ['semantic memory'] }),
      })
    );
  });

  it('throws a typed error when provider dimensions do not match config', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      data: [{ embedding: [0.1, 0.2] }],
    }), { status: 200 })) as unknown as typeof fetch;
    const provider = createOpenAICompatibleEmbeddingProvider({
      baseUrl: 'https://embeddings.local/v1',
      model: 'local-model',
      dimensions: 3,
      fetchImpl,
    });

    await expect(provider.embed({ texts: ['semantic memory'] })).rejects.toBeInstanceOf(EmbeddingProviderError);
  });
});
