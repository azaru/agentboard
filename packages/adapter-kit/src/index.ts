export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function credentialString(
  credentials: Record<string, unknown> | null | undefined,
  key: string
): string | undefined {
  return optionalString(asRecord(credentials)[key]);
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

export function readStateMap(
  config: Record<string, unknown>,
  aliases: string[] = []
): Record<string, string> {
  const keys = ['stateMap', ...aliases];
  for (const key of keys) {
    const value = config[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const result: Record<string, string> = {};
      for (const [externalState, logicalState] of Object.entries(value)) {
        if (typeof logicalState === 'string') result[externalState] = logicalState;
      }
      return result;
    }
  }
  return {};
}
