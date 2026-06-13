import type { Command } from 'commander';
import { apiFetch, printError, getExitCode, type Config } from '../client.js';

interface ContextDoc {
  name: string;
  version: number;
  content: string;
}

interface ContextResponse {
  docs: ContextDoc[];
}

export function registerContext(program: Command, getConfig: () => Config): void {
  program
    .command('context <key>')
    .description('Print context docs (distilled spec)')
    .action(async (key: string) => {
      const config = getConfig();
      try {
        const data = (await apiFetch(config, `/v1/tasks/${key}/context`)) as ContextResponse;
        if (config.json) {
          process.stdout.write(JSON.stringify(data) + '\n');
        } else {
          if (data.docs.length === 0) {
            process.stdout.write('(no context docs)\n');
          } else {
            for (const doc of data.docs) {
              process.stdout.write(`--- ${doc.name} (v${doc.version}) ---\n`);
              process.stdout.write(doc.content + '\n\n');
            }
          }
        }
      } catch (err) {
        printError(config, err);
        process.exitCode = getExitCode(err);
      }
    });
}
