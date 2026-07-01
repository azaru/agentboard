import type { Command } from 'commander';
import { apiClient, printError, getExitCode, requireProject, type Config } from '../client.js';
import { formatKeyValue } from '../output.js';

export function registerDone(program: Command, getConfig: () => Config): void {
  program
    .command('done <key>')
    .description('Mark task done (move to done_state)')
    .option('--output <json>', 'Structured output JSON string')
    .action(async (key: string, opts: { output?: string }) => {
      const config = getConfig();
      try {
        let output: unknown;
        if (opts.output) {
          try {
            output = JSON.parse(opts.output);
          } catch {
            process.stderr.write('Error: --output must be valid JSON\n');
            process.exitCode = 2;
            return;
          }
        }
        const client = apiClient(config);
        const task = await client.completeProjectTask(
          requireProject(config),
          key,
          output === undefined ? {} : { output },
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
