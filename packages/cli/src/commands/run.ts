import type { Command } from 'commander';
import { apiClient, printError, getExitCode, requireProject, type Config } from '../client.js';

export function registerRun(program: Command, getConfig: () => Config): void {
  program
    .command('run <key>')
    .description('Manually trigger a workflow run on a task')
    .requiredOption('--workflow <name>', 'Workflow name')
    .option('--config <json>', 'Workflow config JSON')
    .option('--agent-profile <key>', 'Agent profile key')
    .action(async (key: string, opts: { workflow: string; config?: string; agentProfile?: string }) => {
      const config = getConfig();
      try {
        let workflowConfig: unknown;
        if (opts.config) {
          try {
            workflowConfig = JSON.parse(opts.config);
          } catch {
            process.stderr.write('Error: --config must be valid JSON\n');
            process.exitCode = 2;
            return;
          }
        }
        const client = apiClient(config);
        const result = await client.createProjectTaskRun(requireProject(config), key, {
          workflow: opts.workflow,
          workflowConfig,
          agentProfile: opts.agentProfile,
        });
        if (config.json) {
          process.stdout.write(JSON.stringify(result) + '\n');
        } else {
          process.stdout.write(`run ${result.id} created (status: ${result.status})\n`);
        }
      } catch (err) {
        printError(config, err);
        process.exitCode = getExitCode(err);
      }
    });
}
