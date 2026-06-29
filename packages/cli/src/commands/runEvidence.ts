import type { RunEvidenceSnapshot } from '@agentboard/api-client';
import type { Command } from 'commander';
import {
  CliError,
  apiClient,
  getExitCode,
  printError,
  requireProject,
  type Config,
} from '../client.js';
import { exitCodeFromApiCode } from '../exitCode.js';
import { writeJson } from '../json.js';

export function registerRunEvidence(program: Command, getConfig: () => Config): void {
  program
    .command('run-evidence <runId>')
    .description('Inspect delivered run context evidence and delivered files')
    .option('--file <path>', 'Print one delivered context file by path')
    .action(async (runId: string, opts: { file?: string }) => {
      const config = getConfig();
      try {
        const client = apiClient(config);
        const snapshot = await client.getProjectRunEvidence(requireProject(config), runId);
        const selectedFile = opts.file ? requireDeliveredContextFile(snapshot, opts.file) : null;

        if (config.json) {
          writeJson(
            selectedFile
              ? {
                  command: 'run-evidence',
                  runId,
                  filePath: opts.file,
                  file: selectedFile,
                }
              : {
                  command: 'run-evidence',
                  runId,
                  evidence: snapshot,
                },
          );
          return;
        }

        if (selectedFile) {
          process.stdout.write(selectedFile.content);
          if (!selectedFile.content.endsWith('\n')) {
            process.stdout.write('\n');
          }
          return;
        }

        process.stdout.write(formatRunEvidenceSummary(snapshot));
      } catch (err) {
        printError(config, err);
        process.exitCode = getExitCode(err);
      }
    });
}

function requireDeliveredContextFile(
  snapshot: RunEvidenceSnapshot,
  path: string,
): RunEvidenceSnapshot['deliveredContextFiles'][number] {
  const deliveredFile = snapshot.deliveredContextFiles.find((file) => file.path === path);
  if (deliveredFile) {
    return deliveredFile;
  }
  throw new CliError(
    {
      code: 'not_found',
      message: `Delivered context file '${path}' not found for run '${snapshot.runId}'`,
    },
    exitCodeFromApiCode('not_found'),
  );
}

function formatRunEvidenceSummary(snapshot: RunEvidenceSnapshot): string {
  const lines = [
    `runId: ${snapshot.runId}`,
    `taskId: ${snapshot.taskId}`,
    `snapshotId: ${snapshot.id}`,
    `sourceKeys: ${snapshot.sourceKeys.length > 0 ? snapshot.sourceKeys.join(', ') : '(none)'}`,
    `evidenceCount: ${snapshot.evidence.length}`,
    `documentationCount: ${snapshot.documentation.length}`,
    `renderedContextHash: ${snapshot.renderedContextHash ?? '(not recorded)'}`,
    `renderedContextBytes: ${formatNullableNumber(snapshot.renderedContextBytes)}`,
    `renderedContextTokensEstimate: ${formatNullableNumber(snapshot.renderedContextTokensEstimate)}`,
    `renderedContextRecordedAt: ${snapshot.renderedContextRecordedAt ?? '(not recorded)'}`,
    `deliveredContextFiles: ${snapshot.deliveredContextFiles.length}`,
  ];

  if (snapshot.deliveredContextFiles.length === 0) {
    lines.push('files: (none)');
  } else {
    lines.push('files:');
    for (const file of snapshot.deliveredContextFiles) {
      lines.push(`- ${file.path} (${formatFileMetrics(file)})`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function formatNullableNumber(value: number | null): string {
  return value === null ? '(not recorded)' : String(value);
}

function formatFileMetrics(file: RunEvidenceSnapshot['deliveredContextFiles'][number]): string {
  const details: string[] = [];
  if (typeof file.bytes === 'number') {
    details.push(`${file.bytes} bytes`);
  }
  if (typeof file.tokensEstimate === 'number') {
    details.push(`~${file.tokensEstimate} tokens`);
  }
  if (file.hash) {
    details.push(file.hash);
  }
  return details.join(', ') || 'no metadata';
}
