import type { Command } from 'commander';
import { apiClient, printError, getExitCode, requireProject, type Config } from '../client.js';

export function registerComment(program: Command, getConfig: () => Config): void {
  program
    .command('comment <key> <body...>')
    .description('Add a comment to a task')
    .action(async (key: string, bodyParts: string[]) => {
      const config = getConfig();
      try {
        const client = apiClient(config);
        const body = bodyParts.join(' ');
        const result = await client.addProjectTaskComment(
          requireProject(config),
          key,
          config.worker,
          body,
        );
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
