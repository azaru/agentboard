import type { Command } from 'commander';
import { apiFetch, printError, getExitCode, type Config } from '../client.js';
import { formatKeyValue } from '../output.js';

interface BoardConfig {
  config: {
    states: Record<string, { on_enter?: { mode?: string }; onEnter?: { mode?: string } }>;
  };
}

interface ContextResponse {
  docs: { name: string; version: number; content: string }[];
}

async function findFirstQueueState(config: Config): Promise<string> {
  const boardName = config.board;
  if (!boardName) throw new Error('--board or AGENTBOARD_BOARD is required for next without --column');
  const board = (await apiFetch(config, `/v1/boards/${boardName}`)) as BoardConfig;
  const states = board.config.states;
  for (const [id, def] of Object.entries(states)) {
    if (def?.on_enter?.mode === 'queue' || def?.onEnter?.mode === 'queue') return id;
  }
  throw new Error('No queue state found in board config');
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
        const state = opts.column ?? (await findFirstQueueState(config));

        if (opts.claim) {
          // POST to claim next
          const body: Record<string, unknown> = {
            worker: config.worker,
            ttl_seconds: Number(opts.ttl ?? 60) * 60,
          };
          if (config.board) body.board = config.board;

          const result = await apiFetch(config, `/v1/queues/${state}/next`, {
            method: 'POST',
            body: JSON.stringify(body),
          });

          if (result === null) {
            // 204 — queue empty
            if (config.json) {
              process.stdout.write('null\n');
            } else {
              process.stdout.write('queue empty\n');
            }
            process.exitCode = 0;
            return;
          }

          const task = result as Record<string, unknown>;
          const taskKey = task.key as string;

          // Also fetch context
          let ctx: ContextResponse | null = null;
          try {
            ctx = (await apiFetch(config, `/v1/tasks/${taskKey}/context`)) as ContextResponse;
          } catch {
            // context fetch failure is non-fatal
          }

          if (config.json) {
            process.stdout.write(JSON.stringify({ task, context: ctx?.docs ?? [] }) + '\n');
          } else {
            process.stdout.write(formatKeyValue(flattenForDisplay(task)) + '\n');
            if (ctx && ctx.docs.length > 0) {
              process.stdout.write('\n-- Context --\n');
              for (const doc of ctx.docs) {
                process.stdout.write(`${doc.name} (v${doc.version}):\n${doc.content}\n\n`);
              }
            }
          }
        } else {
          // Peek: list tasks in the queue state without claiming
          const params = new URLSearchParams({ state });
          if (config.board) params.set('board', config.board);
          const tasks = (await apiFetch(config, `/v1/tasks?${params.toString()}`)) as unknown[];
          if (config.json) {
            process.stdout.write(JSON.stringify(tasks[0] ?? null) + '\n');
          } else {
            if (tasks.length === 0) {
              process.stdout.write('queue empty\n');
            } else {
              process.stdout.write(formatKeyValue(flattenForDisplay(tasks[0] as Record<string, unknown>)) + '\n');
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
