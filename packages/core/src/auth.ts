import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Db } from './types.js';
import { getDefaultOrganization } from './projects.js';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function generateToken(): string {
  return `ab_${randomBytes(16).toString('hex')}`;
}

// Cached flag: once we know the table is non-empty we skip the COUNT(*) forever.
// Reset is not needed — once keys are created they are never all deleted in normal operation.
let tableNonEmpty = false;

export async function createApiKey(
  db: Db,
  name: string,
  role: 'admin' | 'worker' | 'adapter',
  options: { projectId?: string | null; capabilities?: string[] } = {}
): Promise<{ id: string; token: string }> {
  const token = generateToken();
  const tokenHash = hashToken(token);
  const org = await getDefaultOrganization(db);

  const res = await db.query<{ id: string }>(
    `INSERT INTO api_keys (name, token_hash, role, organization_id, project_id, capabilities)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [
      name,
      tokenHash,
      role,
      org.id,
      options.projectId ?? null,
      JSON.stringify(options.capabilities ?? []),
    ]
  );

  tableNonEmpty = true;
  return { id: res.rows[0]!.id, token };
}

export async function verifyToken(
  db: Db,
  token: string
): Promise<{
  id: string;
  name: string;
  role: string;
  organizationId: string | null;
  projectId: string | null;
  capabilities: string[];
} | null> {
  if (!tableNonEmpty) {
    // Check table emptiness for bootstrap fallback (one extra query only until first key exists)
    const countRes = await db.query<{ count: string }>(
      'SELECT COUNT(*) as count FROM api_keys'
    );
    const isEmpty = parseInt(countRes.rows[0]!.count) === 0;

    if (!isEmpty) {
      tableNonEmpty = true;
    } else {
      const devToken = process.env['AGENTBOARD_DEV_TOKEN'];
      if (devToken) {
        // Timing-safe compare: hash both sides to fixed-length strings
        const match = timingSafeEqual(
          Buffer.from(hashToken(token)),
          Buffer.from(hashToken(devToken))
        );
        if (match) {
          return {
            id: 'dev',
            name: 'dev',
            role: 'admin',
            organizationId: null,
            projectId: null,
            capabilities: [],
          };
        }
      }
      return null;
    }
  }

  const tokenHash = hashToken(token);
  const res = await db.query<{
    id: string;
    name: string;
    role: string;
    organization_id: string | null;
    project_id: string | null;
    capabilities: unknown;
  }>(
    'SELECT id, name, role, organization_id, project_id, capabilities FROM api_keys WHERE token_hash = $1',
    [tokenHash]
  );

  if (res.rows.length === 0) return null;
  const row = res.rows[0]!;
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    organizationId: row.organization_id,
    projectId: row.project_id,
    capabilities: Array.isArray(row.capabilities)
      ? row.capabilities.filter((item): item is string => typeof item === 'string')
      : [],
  };
}
