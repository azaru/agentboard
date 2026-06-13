import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Db } from './types.js';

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
  role: 'admin' | 'worker' | 'adapter'
): Promise<{ id: string; token: string }> {
  const token = generateToken();
  const tokenHash = hashToken(token);

  const res = await db.query<{ id: string }>(
    `INSERT INTO api_keys (name, token_hash, role)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [name, tokenHash, role]
  );

  tableNonEmpty = true;
  return { id: res.rows[0]!.id, token };
}

export async function verifyToken(
  db: Db,
  token: string
): Promise<{ id: string; name: string; role: string } | null> {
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
          return { id: 'dev', name: 'dev', role: 'admin' };
        }
      }
      return null;
    }
  }

  const tokenHash = hashToken(token);
  const res = await db.query<{ id: string; name: string; role: string }>(
    'SELECT id, name, role FROM api_keys WHERE token_hash = $1',
    [tokenHash]
  );

  if (res.rows.length === 0) return null;
  return res.rows[0]!;
}
