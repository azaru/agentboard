import type { Command } from 'commander';
import { apiFetch, printError, getExitCode, type Config } from '../client.js';
import { formatTable } from '../output.js';

interface Task {
  key: string;
  title: string;
  state: string;
  claimedBy: string | null;
  createdAt: string;
}

export function registerList(program: Command, getConfig: () => Config): void {
  program
    .command('list')
    .description('List mirrored tasks in the current project/legacy board')
    .option('--state <state>', 'Filter by state')
    .option('--mine', 'Show only tasks claimed by this worker')
    .action(async (opts: { state?: string; mine?: boolean }) => {
      const config = getConfig();
      try {
        const params = new URLSearchParams();
        if (config.board) params.set('board', config.board);
        if (opts.state) params.set('state', opts.state);
        if (opts.mine) params.set('claimed', config.worker);
        const qs = params.toString();
        const tasks = (await apiFetch(config, `/v1/tasks${qs ? `?${qs}` : ''}`)) as Task[];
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
