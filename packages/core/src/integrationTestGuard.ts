export const ALLOW_NON_TEST_DATABASE_ENV = 'AGENTBOARD_ALLOW_NON_TEST_DATABASE';

function normalizeDatabaseName(pathname: string): string | null {
  const trimmed = pathname.replace(/^\/+/, '').trim();
  return trimmed.length > 0 ? decodeURIComponent(trimmed) : null;
}

export function extractDatabaseName(databaseUrl: string | null | undefined): string | null {
  const trimmed = databaseUrl?.trim();
  if (!trimmed) return null;

  try {
    const url = new URL(trimmed);
    return normalizeDatabaseName(url.pathname);
  } catch {
    const match = /(?:^|[\s;])dbname=([^\s;]+)/i.exec(trimmed);
    return match ? match[1] : null;
  }
}

export function isClearlyTestDatabase(databaseUrl: string | null | undefined): boolean {
  const databaseName = extractDatabaseName(databaseUrl);
  return databaseName?.toLowerCase().includes('test') ?? false;
}

export function shouldSkipIntegrationTests(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!env['DATABASE_URL']?.trim()) return true;
  if (env[ALLOW_NON_TEST_DATABASE_ENV] === '1') return false;
  return !isClearlyTestDatabase(env['DATABASE_URL']);
}
