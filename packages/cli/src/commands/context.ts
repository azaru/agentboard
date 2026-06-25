import type { Command } from 'commander';
import { apiClient, printError, getExitCode, requireProject, type Config } from '../client.js';
import { writeJson } from '../json.js';

export function registerContext(program: Command, getConfig: () => Config): void {
  program
    .command('context <key>')
    .description('Print context docs (distilled spec)')
    .action(async (key: string) => {
      const config = getConfig();
      try {
        const client = apiClient(config);
        const data = await client.getProjectTaskContext(requireProject(config), key);
        if (config.json) {
          writeJson({
            command: 'context',
            taskKey: key,
            docs: data.docs,
          });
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
