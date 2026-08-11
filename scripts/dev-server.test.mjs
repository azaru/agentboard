import { describe, expect, it } from 'vitest';
import {
  createDevProcessPlan,
  createShutdownController,
  formatProcessExit,
} from './dev-server.mjs';

describe('development process plan', () => {
  it('builds TypeScript and the web bundle sequentially before watchers', () => {
    const plan = createDevProcessPlan('pnpm-test');

    expect(plan.initialBuilds.map(({ label }) => label)).toEqual([
      'TypeScript build',
      'web build',
    ]);
    expect(plan.initialBuilds[1]).toMatchObject({
      command: 'pnpm-test',
      args: ['--filter', '@agentboard/web', 'build'],
    });
  });

  it('uses a TypeScript watcher, Vite build watcher, and server watcher', () => {
    const plan = createDevProcessPlan('pnpm-test');

    expect(plan.watchers).toMatchObject([
      { label: 'TypeScript watch', args: ['build:watch'] },
      {
        label: 'Vite web watch',
        args: ['--filter', '@agentboard/web', 'exec', 'vite', 'build', '--watch'],
      },
      { label: 'server watch', args: ['--env-file=.env', '--watch', 'packages/server/dist/main.js'] },
    ]);
  });
});

describe('development process failures', () => {
  it('describes startup and exit failures without losing the label', () => {
    expect(formatProcessExit('web build', {
      code: null,
      signal: null,
      error: new Error('missing command'),
    })).toBe('web build failed to start: missing command');
    expect(formatProcessExit('server watch', {
      code: 1,
      signal: null,
      error: null,
    })).toBe('server watch exited with code 1');
  });
});

describe('development process shutdown', () => {
  it('keeps repeated programmatic shutdown requests graceful', async () => {
    let gracefulStops = 0;
    let forcedStops = 0;
    const shutdown = createShutdownController({
      stop: async () => {
        gracefulStops += 1;
      },
      force: () => {
        forcedStops += 1;
      },
    });

    await shutdown.handleSignal();
    await shutdown.requestShutdown(0);
    await shutdown.requestShutdown(1);

    expect(gracefulStops).toBe(1);
    expect(forcedStops).toBe(0);
    expect(shutdown.exitCode()).toBe(1);
  });

  it('force-stops only after a second operating-system signal', async () => {
    let forcedStops = 0;
    const shutdown = createShutdownController({
      stop: async () => {},
      force: () => {
        forcedStops += 1;
      },
    });

    await shutdown.handleSignal();
    expect(forcedStops).toBe(0);

    await shutdown.handleSignal();
    expect(forcedStops).toBe(1);
  });
});
