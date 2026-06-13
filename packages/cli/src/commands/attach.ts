import type { Command } from 'commander';
import { readFileSync } from 'fs';
import { basename } from 'path';
import { apiFetch, printError, getExitCode, type Config } from '../client.js';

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
        const result = (await apiFetch(config, `/v1/tasks/${key}/context`, {
          method: 'POST',
          body: JSON.stringify({ name, content, created_by: config.worker }),
        })) as Record<string, unknown>;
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
