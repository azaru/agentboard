import type { Command } from 'commander';
import { apiClient, printError, getExitCode, requireProject, type Config } from '../client.js';
import { formatKeyValue } from '../output.js';
import { writeJson } from '../json.js';
import { parseTtlSeconds } from './ttl.js';

export function registerClaim(program: Command, getConfig: () => Config): void {
  program
    .command('claim <key>')
    .description('Claim or renew lease on a specific task')
    .option('--ttl <min>', 'Lease TTL in minutes', '60')
    .action(async (key: string, opts: { ttl?: string }) => {
      const config = getConfig();
      try {
        const ttlSeconds = parseTtlSeconds(opts.ttl);
        const client = apiClient(config);
        const task = await client.claimProjectTask(
          requireProject(config),
          key,
          config.worker,
          ttlSeconds,
          'attended-cli',
        );
        if (config.json) {
          writeJson({
            command: 'claim',
            task,
          });
        } else {
          process.stdout.write(
            formatKeyValue(flattenForDisplay(task as unknown as Record<string, unknown>)) + '\n',
          );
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
