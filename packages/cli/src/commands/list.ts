import type { Command } from 'commander';
import { apiClient, printError, getExitCode, requireProject, type Config } from '../client.js';
import { formatTable } from '../output.js';

export function registerList(program: Command, getConfig: () => Config): void {
  program
    .command('list')
    .description('List mirrored tasks in the current project')
    .option('--state <state>', 'Filter by state')
    .option('--mine', 'Show only tasks claimed by this worker')
    .action(async (opts: { state?: string; mine?: boolean }) => {
      const config = getConfig();
      try {
        const client = apiClient(config);
        const project = requireProject(config);
        const filter = {
          state: opts.state,
          claimed: opts.mine ? config.worker : undefined,
        };
        const tasks = await client.listProjectTasks(project, {
          state: filter.state,
          claimedBy: filter.claimed,
        });
        if (config.json) {
          process.stdout.write(JSON.stringify(tasks) + '\n');
        } else {
          const rows = tasks.map((t) => ({
            key: t.key,
            state: t.state,
            claimedBy: t.claimedBy ?? '',
            title: t.title,
          }));
          process.stdout.write(formatTable(rows) + '\n');
        }
      } catch (err) {
        printError(config, err);
        process.exitCode = getExitCode(err);
      }
    });
}
