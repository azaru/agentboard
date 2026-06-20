import type { Command } from 'commander';
import { readFileSync } from 'fs';
import { apiFetch, ApiResponseError, printError, getExitCode, type Config } from '../client.js';

interface ApplyResponse {
  board: Record<string, unknown>;
  warnings: string[];
}

export function registerApply(program: Command, getConfig: () => Config): void {
  program
    .command('apply [file]')
    .description('Admin/dev: import template YAML through the compatibility API (default ./agentboard.yaml)')
    .action(async (file: string | undefined) => {
      const config = getConfig();
      const filePath = file ?? './agentboard.yaml';
      let yaml: string;
      try {
        yaml = readFileSync(filePath, 'utf-8');
      } catch (err) {
        process.stderr.write(`Error reading file ${filePath}: ${(err as Error).message}\n`);
        process.exitCode = 1;
        return;
      }

      try {
        const result = (await apiFetch(config, '/v1/boards/apply', {
          method: 'POST',
          body: JSON.stringify({ yaml }),
        })) as ApplyResponse;

        if (config.json) {
          process.stdout.write(JSON.stringify(result) + '\n');
        } else {
          if (result.warnings.length > 0) {
            process.stdout.write('Warnings:\n');
            for (const w of result.warnings) process.stdout.write(`  - ${w}\n`);
          }
          process.stdout.write(`applied board: ${result.board.name ?? ''}\n`);
        }
      } catch (err) {
        if (err instanceof ApiResponseError && err.apiError.code === 'validation_failed') {
          process.exitCode = 6;
        } else {
          process.exitCode = getExitCode(err);
        }
        printError(config, err);
      }
    });
}
