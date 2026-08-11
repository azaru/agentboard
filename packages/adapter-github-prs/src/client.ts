export function gitHubHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agentboard',
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}
