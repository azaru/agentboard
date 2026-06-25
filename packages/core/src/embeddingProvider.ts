import { ValidationError } from './errors.js';

export interface EmbeddingProvider {
  model: string;
  dimensions: number;
  embed(input: { texts: string[] }): Promise<number[][]>;
}

export interface OpenAICompatibleEmbeddingProviderConfig {
  baseUrl: string;
  apiKey?: string;
  model: string;
  dimensions: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class EmbeddingProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmbeddingProviderError';
  }
}

function validateDimensions(dimensions: number): void {
  if (!Number.isInteger(dimensions) || dimensions <= 0) {
    throw new ValidationError('Embedding dimensions must be a positive integer', [
      'Embedding dimensions must be a positive integer',
    ]);
  }
}

function validateEmbeddingVector(vector: unknown, dimensions: number): number[] {
  if (!Array.isArray(vector) || vector.length !== dimensions) {
    throw new EmbeddingProviderError(`Embedding response dimension mismatch: expected ${dimensions}`);
  }
  const values = vector.map((value) => Number(value));
  if (values.some((value) => !Number.isFinite(value))) {
    throw new EmbeddingProviderError('Embedding response contains a non-numeric value');
  }
  return values;
}

function embeddingsEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/embeddings') ? trimmed : `${trimmed}/embeddings`;
}

export function createOpenAICompatibleEmbeddingProvider(
  config: OpenAICompatibleEmbeddingProviderConfig
): EmbeddingProvider {
  if (!config.baseUrl.trim()) {
    throw new ValidationError('Embedding provider baseUrl is required', ['Embedding provider baseUrl is required']);
  }
  if (!config.model.trim()) {
    throw new ValidationError('Embedding provider model is required', ['Embedding provider model is required']);
  }
  validateDimensions(config.dimensions);

  const fetchImpl = config.fetchImpl ?? globalThis.fetch;
  if (!fetchImpl) {
    throw new EmbeddingProviderError('global fetch is not available');
  }

  return {
    model: config.model,
    dimensions: config.dimensions,
    async embed(input) {
      if (input.texts.length === 0) return [];
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), config.timeoutMs ?? 10_000);
      try {
        const response = await fetchImpl(embeddingsEndpoint(config.baseUrl), {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: config.model,
            input: input.texts,
          }),
          signal: controller.signal,
        });
        if (!response.ok) {
          const body = await response.text().catch(() => '');
          throw new EmbeddingProviderError(
            `Embedding provider returned ${response.status}${body ? `: ${body.slice(0, 200)}` : ''}`
          );
        }
        const payload = await response.json() as { data?: Array<{ embedding?: unknown }> };
        const data = Array.isArray(payload.data) ? payload.data : [];
        if (data.length !== input.texts.length) {
          throw new EmbeddingProviderError(
            `Embedding response count mismatch: expected ${input.texts.length}, got ${data.length}`
          );
        }
        return data.map(item => validateEmbeddingVector(item.embedding, config.dimensions));
      } catch (err: unknown) {
        if (err instanceof EmbeddingProviderError) throw err;
        if (err instanceof Error && err.name === 'AbortError') {
          throw new EmbeddingProviderError('Embedding provider request timed out');
        }
        throw new EmbeddingProviderError(err instanceof Error ? err.message : String(err));
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}

export function createEmbeddingProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env
): EmbeddingProvider | null {
  const baseUrl = env['AGENTBOARD_EMBEDDINGS_BASE_URL'];
  const model = env['AGENTBOARD_EMBEDDINGS_MODEL'];
  const dimensions = env['AGENTBOARD_EMBEDDINGS_DIMENSIONS'];
  if (!baseUrl && !model && !dimensions) return null;
  if (!baseUrl || !model || !dimensions) return null;
  const parsedDimensions = Number(dimensions);
  if (!Number.isInteger(parsedDimensions) || parsedDimensions <= 0) return null;
  const timeout = env['AGENTBOARD_EMBEDDINGS_TIMEOUT_MS']
    ? Number(env['AGENTBOARD_EMBEDDINGS_TIMEOUT_MS'])
    : undefined;
  return createOpenAICompatibleEmbeddingProvider({
    baseUrl,
    apiKey: env['AGENTBOARD_EMBEDDINGS_API_KEY'],
    model,
    dimensions: parsedDimensions,
    timeoutMs: Number.isFinite(timeout) && timeout! > 0 ? timeout : undefined,
  });
}
