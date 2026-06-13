import type { Command } from 'commander';
import { apiFetch, printError, getExitCode, type Config } from '../client.js';
import { formatKeyValue } from '../output.js';

export function registerDone(program: Command, getConfig: () => Config): void {
  program
    .command('done <key>')
    .description('Mark task done (move to done_state)')
    .option('--output <json>', 'Structured output JSON string')
    .action(async (key: string, opts: { output?: string }) => {
      const config = getConfig();
      try {
        const body: Record<string, unknown> = { worker: config.worker };
        if (opts.output) {
          try {
            body.output = JSON.parse(opts.output);
          } catch {
            process.stderr.write('Error: --output must be valid JSON\n');
            process.exitCode = 2;
            return;
          }
        }
        const task = (await apiFetch(config, `/v1/tasks/${key}/done`, {
          method: 'POST',
          body: JSON.stringify(body),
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
