import type { Command } from 'commander';
import { apiFetch, printError, getExitCode, requireProject, type Config } from '../client.js';

export function registerChecklist(program: Command, getConfig: () => Config): void {
  program
    .command('checklist <key> <item...>')
    .description('Mark a task checklist item as checked')
    .action(async (key: string, itemParts: string[]) => {
      const config = getConfig();
      try {
        const item = itemParts.join(' ').trim();
        const project = encodeURIComponent(requireProject(config));
        const taskKey = encodeURIComponent(key);
        await apiFetch(config, `/v1/projects/${project}/tasks/${taskKey}/checklist/items`, {
          method: 'POST',
          body: JSON.stringify({ item }),
        });
        if (config.json) {
          process.stdout.write(JSON.stringify({ ok: true, key, item }) + '\n');
        } else {
          process.stdout.write(`checklist item checked\n`);
        }
      } catch (err) {
        printError(config, err);
        process.exitCode = getExitCode(err);
      }
    });
}
