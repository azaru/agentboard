import type { Command } from 'commander';
import { apiFetch, printError, getExitCode, type Config } from '../client.js';

export function registerRun(program: Command, getConfig: () => Config): void {
  program
    .command('run <key>')
    .description('Manually trigger a workflow run on a task')
    .requiredOption('--workflow <name>', 'Workflow name')
    .option('--config <json>', 'Workflow config JSON')
    .action(async (key: string, opts: { workflow: string; config?: string }) => {
      const config = getConfig();
      try {
        const body: Record<string, unknown> = { workflow: opts.workflow };
        if (opts.config) {
          try {
            body.workflow_config = JSON.parse(opts.config);
          } catch {
            process.stderr.write('Error: --config must be valid JSON\n');
            process.exitCode = 2;
            return;
          }
        }
        const result = (await apiFetch(config, `/v1/tasks/${key}/runs`, {
          method: 'POST',
          body: JSON.stringify(body),
        })) as Record<string, unknown>;
        if (config.json) {
          process.stdout.write(JSON.stringify(result) + '\n');
        } else {
          process.stdout.write(`run ${result.id} created (status: ${result.status})\n`);
        }
      } catch (err) {
        printError(config, err);
        process.exitCode = getExitCode(err);
      }
    });
}
