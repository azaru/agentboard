import type { Command } from 'commander';
import { apiFetch, printError, getExitCode, type Config } from '../client.js';
import { formatKeyValue } from '../output.js';

export function registerClaim(program: Command, getConfig: () => Config): void {
  program
    .command('claim <key>')
    .description('Claim or renew lease on a specific task')
    .option('--ttl <min>', 'Lease TTL in minutes', '60')
    .action(async (key: string, opts: { ttl?: string }) => {
      const config = getConfig();
      try {
        const task = (await apiFetch(config, `/v1/tasks/${key}/claim`, {
          method: 'POST',
          body: JSON.stringify({
            worker: config.worker,
            ttl_seconds: Number(opts.ttl ?? 60) * 60,
          }),
        })) as Record<string, unknown>;
        if (config.json) {
          process.stdout.write(JSON.stringify(task) + '\n');
        } else {
          process.stdout.write(formatKeyValue(flattenForDisplay(task)) + '\n');
        }
      } catch (err) {
        printError(config, err);
        process.exitCode = getExitCode(err);
      }
    });
}

function flattenForDisplay(task: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(task)) {
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = JSON.stringify(v);
    } else if (Array.isArray(v)) {
      out[k] = `[${v.length} items]`;
    } else {
      out[k] = v;
    }
  }
  return out;
}
