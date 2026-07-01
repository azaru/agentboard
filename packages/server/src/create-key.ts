// CLI entrypoint: pnpm create-key -- --name <name> --role <role>
// Prints the raw token once to stdout.

import { createApiKey } from '@agentboard/core';
import { createPool } from '@agentboard/core/infra';

function parseArgs(argv: string[]): { name?: string; role?: string; project?: string; capabilities?: string[] } {
  const result: { name?: string; role?: string; project?: string; capabilities?: string[] } = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--name' && argv[i + 1]) result.name = argv[++i];
    if (argv[i] === '--role' && argv[i + 1]) result.role = argv[++i];
    if (argv[i] === '--project' && argv[i + 1]) result.project = argv[++i];
    if (argv[i] === '--capabilities' && argv[i + 1]) {
      result.capabilities = argv[++i]!.split(',').map((item) => item.trim()).filter(Boolean);
    }
  }
  return result;
}

const { name, role, project, capabilities } = parseArgs(process.argv.slice(2));

if (!name || !role) {
  console.error('Usage: create-key --name <name> --role admin|worker|adapter [--project <project-id>] [--capabilities clarify,implement]');
  process.exit(1);
}

if (!['admin', 'worker', 'adapter'].includes(role)) {
  console.error('role must be one of: admin, worker, adapter');
  process.exit(1);
}

const pool = createPool();
try {
  const { token } = await createApiKey(pool, name, role as 'admin' | 'worker' | 'adapter', {
    projectId: project,
    capabilities,
  });
  console.log(token);
} catch (err) {
  console.error(err);
  process.exit(1);
} finally {
  await pool.end();
}
