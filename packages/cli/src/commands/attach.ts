import type { Command } from 'commander';
import { readFileSync } from 'fs';
import { basename } from 'path';
import { apiClient, printError, getExitCode, requireProject, type Config } from '../client.js';

export function registerAttach(program: Command, getConfig: () => Config): void {
  program
    .command('attach <key> <file>')
    .description('Attach a context doc to a task')
    .option('--name <doc-name>', 'Document name (defaults to file basename)')
    .action(async (key: string, file: string, opts: { name?: string }) => {
      const config = getConfig();
      try {
        let content: string;
        try {
          content = readFileSync(file, 'utf-8');
        } catch (err) {
          process.stderr.write(`Error reading file: ${(err as Error).message}\n`);
          process.exitCode = 1;
          return;
        }
        const name = opts.name ?? basename(file);
        const client = apiClient(config);
        const result = await client.attachProjectTaskContext(requireProject(config), key, {
          name,
          content,
          createdBy: config.worker,
        });
        if (config.json) {
          process.stdout.write(JSON.stringify(result) + '\n');
        } else {
          process.stdout.write(`attached ${name}\n`);
        }
      } catch (err) {
        printError(config, err);
        process.exitCode = getExitCode(err);
      }
    });
}
