export class ValidationError extends Error {
  constructor(message: string, readonly errors: string[] = [message]) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export function credentialString(
  credentials: Record<string, unknown> | null | undefined,
  key: string
): string | undefined {
  const value = credentials?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function normalizeAtlassianBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return raw.replace(/\/+$/, '');
  }
  if (url.hostname.toLowerCase().endsWith('.atlassian.net')) {
    return url.origin;
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

export function basicAuthHeader(username: string, secret: string): string {
  return `Basic ${Buffer.from(`${username}:${secret}`).toString('base64')}`;
}

export function basicJsonHeaders(
  username: string,
  secret: string,
  extraHeaders: Record<string, string> = {}
): Record<string, string> {
  return {
    Authorization: basicAuthHeader(username, secret),
    Accept: 'application/json',
    ...extraHeaders,
  };
}
