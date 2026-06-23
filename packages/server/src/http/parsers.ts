import { ValidationError } from '@agentboard/core';

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

export function parseCredentials(
  body: { credentials?: unknown },
  allowNull = false
): Record<string, unknown> | null | undefined {
  if (!hasOwn(body, 'credentials')) return undefined;
  if (body.credentials === null) return allowNull ? null : undefined;
  const credentials = asRecord(body.credentials);
  if (!credentials) {
    throw new ValidationError('credentials must be a JSON object', ['credentials must be a JSON object']);
  }
  return credentials;
}

export function stringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(item => typeof item === 'string' ? item.trim() : '').filter(Boolean);
  }
  if (typeof value === 'string') return value.split(',').map(item => item.trim()).filter(Boolean);
  return [];
}
