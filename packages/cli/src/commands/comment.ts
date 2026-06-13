import type { Command } from 'commander';
import { apiFetch, printError, getExitCode, type Config } from '../client.js';

export function registerComment(program: Command, getConfig: () => Config): void {
  program
    .command('comment <key> <body...>')
    .description('Add a comment to a task')
    .action(async (key: string, bodyParts: string[]) => {
      const config = getConfig();
      try {
        const result = (await apiFetch(config, `/v1/tasks/${key}/comments`, {
          method: 'POST',
          body: JSON.stringify({
            author: config.worker,
            body: bodyParts.join(' '),
          }),
        })) as Record<string, unknown>;
        if (config.json) {
          process.stdout.write(JSON.stringify(result) + '\n');
        } else {
          process.stdout.write(`comment added\n`);
        }
      } catch (err) {
        printError(config, err);
        process.exitCode = getExitCode(err);
      }
    });
}
