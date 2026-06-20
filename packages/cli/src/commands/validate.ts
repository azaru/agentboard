import type { Command } from 'commander';
import { readFileSync } from 'fs';
import { apiFetch, ApiResponseError, printError, getExitCode, type Config } from '../client.js';

interface ValidateResponse {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function registerValidate(program: Command, getConfig: () => Config): void {
  program
    .command('validate [file]')
    .description('Admin/dev: validate template/import YAML (default ./agentboard.yaml); exit 6 on errors')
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
        const result = (await apiFetch(config, '/v1/boards/validate', {
          method: 'POST',
          body: JSON.stringify({ yaml }),
        })) as ValidateResponse;

        if (config.json) {
          process.stdout.write(JSON.stringify(result) + '\n');
        } else {
          if (result.errors.length > 0) {
            process.stdout.write('Errors:\n');
            for (const e of result.errors) process.stdout.write(`  - ${e}\n`);
          }
          if (result.warnings.length > 0) {
            process.stdout.write('Warnings:\n');
            for (const w of result.warnings) process.stdout.write(`  - ${w}\n`);
          }
          if (result.valid) {
            process.stdout.write('valid\n');
          }
        }

        if (!result.valid) {
          process.exitCode = 6;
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
