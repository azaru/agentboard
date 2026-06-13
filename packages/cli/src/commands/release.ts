import type { Command } from 'commander';
import { apiFetch, printError, getExitCode, type Config } from '../client.js';

export function registerRelease(program: Command, getConfig: () => Config): void {
  program
    .command('release <key>')
    .description('Release lease on a task')
    .action(async (key: string) => {
      const config = getConfig();
      try {
        await apiFetch(config, `/v1/tasks/${key}/release`, {
          method: 'POST',
          body: JSON.stringify({ worker: config.worker }),
        });
        if (config.json) {
          process.stdout.write(JSON.stringify({ ok: true }) + '\n');
        } else {
          process.stdout.write(`released ${key}\n`);
        }
      } catch (err) {
        printError(config, err);
        process.exitCode = getExitCode(err);
      }
    });
}
