import { ValidationError } from './errors.js';
import type { RunUsage } from './types.js';

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function optionalNonNegativeNumber(value: unknown, path: string, errors: string[]): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    errors.push(`${path} must be a non-negative number`);
    return undefined;
  }
  return value;
}

function optionalString(value: unknown, path: string, errors: string[]): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || !value.trim()) {
    errors.push(`${path} must be a non-empty string`);
    return undefined;
  }
  return value.trim();
}

export function normalizeRunUsage(value: unknown): RunUsage | null {
  if (value === undefined || value === null) return null;
  const record = asRecord(value);
  if (!record) {
    throw new ValidationError('invalid run usage', ['usage must be an object']);
  }

  const errors: string[] = [];
  const tokensRecord = asRecord(record['tokens']);
  const inputTokens = optionalNonNegativeNumber(
    record['inputTokens'] ?? record['input_tokens'] ?? tokensRecord?.['input'],
    'usage.tokens.input',
    errors
  );
  const outputTokens = optionalNonNegativeNumber(
    record['outputTokens'] ?? record['output_tokens'] ?? tokensRecord?.['output'],
    'usage.tokens.output',
    errors
  );
  const totalTokens = optionalNonNegativeNumber(
    record['totalTokens'] ?? record['total_tokens'] ?? tokensRecord?.['total'],
    'usage.tokens.total',
    errors
  ) ?? (
    inputTokens !== undefined || outputTokens !== undefined
      ? (inputTokens ?? 0) + (outputTokens ?? 0)
      : undefined
  );

  const costRecord = asRecord(record['cost']);
  const costAmount = optionalNonNegativeNumber(
    record['costAmount'] ?? record['cost_amount'] ?? costRecord?.['amount'],
    'usage.cost.amount',
    errors
  );
  const currency = optionalString(
    record['currency'] ?? costRecord?.['currency'],
    'usage.cost.currency',
    errors
  )?.toUpperCase();
  if (currency !== undefined && !/^[A-Z]{3}$/.test(currency)) {
    errors.push('usage.cost.currency must be an ISO-4217 currency code');
  }
  if ((costAmount === undefined) !== (currency === undefined)) {
    errors.push('usage.cost.amount and usage.cost.currency must be provided together');
  }

  const latencyMs = optionalNonNegativeNumber(
    record['latencyMs'] ?? record['latency_ms'],
    'usage.latencyMs',
    errors
  );
  const source = optionalString(record['source'], 'usage.source', errors);

  if (errors.length > 0) throw new ValidationError('invalid run usage', errors);

  const usage: RunUsage = {};
  if (inputTokens !== undefined || outputTokens !== undefined || totalTokens !== undefined) {
    usage.tokens = {
      ...(inputTokens !== undefined ? { input: inputTokens } : {}),
      ...(outputTokens !== undefined ? { output: outputTokens } : {}),
      ...(totalTokens !== undefined ? { total: totalTokens } : {}),
    };
  }
  if (costAmount !== undefined && currency !== undefined) {
    usage.cost = { amount: costAmount, currency };
  }
  if (latencyMs !== undefined) usage.latencyMs = latencyMs;
  if (source !== undefined) usage.source = source;

  return Object.keys(usage).length > 0 ? usage : null;
}

export function outputWithNormalizedUsage(output: unknown, explicitUsage?: unknown): {
  output: unknown;
  usage: RunUsage | null;
} {
  const record = asRecord(output);
  const usage = normalizeRunUsage(explicitUsage ?? record?.['usage']);
  if (!usage) return { output: output ?? {}, usage: null };
  return {
    output: {
      ...(record ?? {}),
      usage,
    },
    usage,
  };
}
