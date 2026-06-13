// CLI entrypoint: npm run create-key -- --name <name> --role <role>
// Prints the raw token once to stdout.

import { createPool, createApiKey } from '@agentboard/core';

function parseArgs(argv: string[]): { name?: string; role?: string } {
  const result: { name?: string; role?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--name' && argv[i + 1]) result.name = argv[++i];
    if (argv[i] === '--role' && argv[i + 1]) result.role = argv[++i];
  }
  return result;
}

const { name, role } = parseArgs(process.argv.slice(2));

if (!name || !role) {
  console.error('Usage: create-key --name <name> --role admin|worker|adapter');
  process.exit(1);
}

if (!['admin', 'worker', 'adapter'].includes(role)) {
  console.error('role must be one of: admin, worker, adapter');
  process.exit(1);
}

const pool = createPool();
try {
  const { token } = await createApiKey(pool, name, role as 'admin' | 'worker' | 'adapter');
  console.log(token);
} catch (err) {
  console.error(err);
  process.exit(1);
} finally {
  await pool.end();
}
