export type RandomIdFactory = () => string;

function defaultRandomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function createIdempotencyKey(scope: string, randomId: RandomIdFactory = defaultRandomId): string {
  const normalizedScope = scope.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!normalizedScope) throw new Error('An idempotency scope is required');
  return `${normalizedScope}-${randomId()}`;
}
