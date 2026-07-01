import type { Command } from 'commander';
import type { AgentBoardApiClient } from '@agentboard/api-client';
import type {
  ContextResponse,
  WorkflowStateDefinition,
} from '@agentboard/contracts';
import { apiClient, printError, getExitCode, requireProject, type Config } from '../client.js';
import { formatKeyValue } from '../output.js';
import { writeJson } from '../json.js';
import { parseTtlSeconds } from './ttl.js';

async function findFirstQueueState(
  config: Config,
  client: AgentBoardApiClient,
): Promise<string> {
  const projectIdOrSlug = requireProject(config);
  const project = await client.getProject(projectIdOrSlug);
  return firstQueueState(project.config.states, 'project config');
}

function firstQueueState(
  states: Record<string, WorkflowStateDefinition>,
  source: string
): string {
  for (const [id, def] of Object.entries(states)) {
    if (def?.onEnter?.mode === 'queue') return id;
  }
  throw new Error(`No queue state found in ${source}`);
}

export function registerNext(program: Command, getConfig: () => Config): void {
  program
    .command('next')
    .description('Peek or atomically claim next queued task')
    .option('--column <state>', 'Queue state to claim from')
    .option('--claim', 'Atomically claim the task')
    .option('--ttl <min>', 'Lease TTL in minutes', '60')
    .action(async (opts: { column?: string; claim?: boolean; ttl?: string }) => {
      const config = getConfig();
      try {
        const ttlSeconds = parseTtlSeconds(opts.ttl);
        const client = apiClient(config);
        const project = requireProject(config);
        const state = opts.column ?? (await findFirstQueueState(config, client));

        if (opts.claim) {
          const task = await client.claimNextProjectTask(project, {
            state,
            worker: config.worker,
            ttlSeconds,
            source: 'attended-cli',
          });

          if (task === null) {
            if (config.json) {
              writeJson({
                command: 'next',
                claimed: true,
                empty: true,
                task: null,
                context: [],
              });
            } else {
              process.stdout.write('queue empty\n');
            }
            process.exitCode = 0;
            return;
          }

          let ctx: ContextResponse | null = null;
          try {
            ctx = await client.getProjectTaskContext(project, task.key);
          } catch {
            // context fetch failure is non-fatal
          }

          if (config.json) {
            writeJson({
              command: 'next',
              claimed: true,
              empty: false,
              task,
              context: ctx?.docs ?? [],
            });
          } else {
            process.stdout.write(
              formatKeyValue(flattenForDisplay(task as unknown as Record<string, unknown>)) + '\n',
            );
            if (ctx && ctx.docs.length > 0) {
              process.stdout.write('\n-- Context --\n');
              for (const doc of ctx.docs) {
                process.stdout.write(`${doc.name} (v${doc.version}):\n${doc.content}\n\n`);
              }
            }
          }
        } else {
          const tasks = await client.listProjectTasks(project, { state });
          if (config.json) {
            writeJson({
              command: 'next',
              claimed: false,
              empty: tasks.length === 0,
              task: tasks[0] ?? null,
            });
          } else {
            if (tasks.length === 0) {
              process.stdout.write('queue empty\n');
            } else {
              process.stdout.write(
                formatKeyValue(flattenForDisplay(tasks[0] as unknown as Record<string, unknown>)) + '\n',
              );
            }
          }
        }
      } catch (err) {
        printError(config, err);
        process.exitCode = getExitCode(err);
      }
    });
}

function flattenForDisplay(task: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(task)) {
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = JSON.stringify(v);
    } else if (Array.isArray(v)) {
      out[k] = `[${v.length} items]`;
    } else {
      out[k] = v;
    }
  }
  return out;
}
