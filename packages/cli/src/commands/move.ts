import type { Command } from 'commander';
import { apiClient, printError, getExitCode, requireProject, type Config } from '../client.js';
import { formatKeyValue } from '../output.js';

export function registerMove(program: Command, getConfig: () => Config): void {
  program
    .command('move <key> <state>')
    .description('Move task to a new state')
    .action(async (key: string, state: string) => {
      const config = getConfig();
      try {
        const client = apiClient(config);
        const task = await client.moveProjectTask(
          requireProject(config),
          key,
          state,
          config.worker,
        );
        if (config.json) {
          process.stdout.write(JSON.stringify(task) + '\n');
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
