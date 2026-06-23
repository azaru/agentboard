import type { Command } from 'commander';
import { parseSseChunk } from '../sse.js';
import { requireProject, type Config } from '../client.js';

export function registerWatch(program: Command, getConfig: () => Config): void {
  program
    .command('watch <state>')
    .description('Stream events for a state as NDJSON (SSE client)')
    .action(async (state: string) => {
      const config = getConfig();
      // watch always outputs NDJSON; --json flag is implied
      await runWatch(config, state);
    });
}

async function runWatch(config: Config, state: string): Promise<void> {
  let lastId: string | undefined;
  const project = requireProject(config);

  while (true) {
    const params = new URLSearchParams({ type: 'task.state_changed' });
    params.set('project', project);
    // filtering by state would require server support; pass it and let server decide
    params.set('state', state);
    if (lastId !== undefined) params.set('since', lastId);

    const url = `${config.url}/v1/events/stream?${params.toString()}`;
    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
      'Cache-Control': 'no-cache',
    };
    if (config.token) headers['Authorization'] = `Bearer ${config.token}`;

    let res: Response;
    try {
      res = await fetch(url, { headers });
    } catch {
      // network drop — reconnect after 1s
      await delay(1000);
      continue;
    }

    if (!res.ok || !res.body) {
      await delay(1000);
      continue;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let dropped = false;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) { dropped = true; break; }

        const text = decoder.decode(value, { stream: true });
        const result = parseSseChunk(buffer, text);
        buffer = result.buffer;

        for (const ev of result.events) {
          if (ev.id) lastId = ev.id;
          if (!ev.data) continue;
          // parse the data and emit as NDJSON
          let payload: unknown;
          try {
            payload = JSON.parse(ev.data);
          } catch {
            payload = ev.data;
          }
          const line = JSON.stringify({ id: ev.id, event: ev.event, data: payload });
          process.stdout.write(line + '\n');
        }
      }
    } catch {
      dropped = true;
    } finally {
      reader.releaseLock();
    }

    if (dropped) {
      // reconnect after 1s with last known id
      await delay(1000);
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
