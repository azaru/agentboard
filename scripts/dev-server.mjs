import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHUTDOWN_TIMEOUT_MS = 5000;
const PNPM_COMMAND = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

/**
 * Keep the command graph explicit. The initial builds are awaited in order;
 * only then do the long-running watchers and server start.
 */
export function createDevProcessPlan(pnpmCommand = PNPM_COMMAND) {
  return {
    initialBuilds: [
      {
        label: 'TypeScript build',
        command: pnpmCommand,
        args: ['build'],
      },
      {
        label: 'web build',
        command: pnpmCommand,
        args: ['--filter', '@agentboard/web', 'build'],
      },
    ],
    watchers: [
      {
        label: 'TypeScript watch',
        command: pnpmCommand,
        args: ['build:watch'],
      },
      {
        label: 'Vite web watch',
        command: pnpmCommand,
        args: ['--filter', '@agentboard/web', 'exec', 'vite', 'build', '--watch'],
      },
      {
        label: 'server watch',
        command: process.execPath,
        args: ['--env-file=.env', '--watch', 'packages/server/dist/main.js'],
      },
    ],
  };
}

export function formatProcessExit(label, result) {
  if (result.error) return `${label} failed to start: ${result.error.message}`;
  if (result.signal) return `${label} exited after ${result.signal}`;
  return `${label} exited with code ${result.code ?? 'unknown'}`;
}

const activeProcesses = new Set();

function spawnManaged(spec) {
  let child;
  try {
    child = spawn(spec.command, spec.args, {
      cwd: REPOSITORY_ROOT,
      env: { ...process.env },
      stdio: 'inherit',
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
  } catch (error) {
    return {
      ...spec,
      child: null,
      exit: Promise.resolve({ code: null, signal: null, error }),
    };
  }

  let settled = false;
  const exit = new Promise(resolve => {
    const settle = result => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    child.once('error', error => settle({ code: null, signal: null, error }));
    child.once('exit', (code, signal) => settle({ code, signal, error: null }));
  });
  const managed = { ...spec, child, exit };
  activeProcesses.add(managed);
  void exit.then(() => activeProcesses.delete(managed));
  return managed;
}

function processIsRunning(child) {
  return child && child.exitCode === null && child.signalCode === null;
}

function signalProcess(managed, signal) {
  if (!processIsRunning(managed.child)) return;

  try {
    if (process.platform === 'win32') {
      managed.child.kill(signal);
    } else if (managed.child.pid) {
      process.kill(-managed.child.pid, signal);
    }
  } catch (error) {
    if (error?.code !== 'ESRCH') {
      console.error(`[dev-server] unable to stop ${managed.label}:`, error);
    }
  }
}

function waitForTimeout(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function stopActiveProcesses() {
  const processes = [...activeProcesses];
  processes.forEach(process => signalProcess(process, 'SIGTERM'));
  await Promise.race([
    Promise.all(processes.map(process => process.exit)),
    waitForTimeout(SHUTDOWN_TIMEOUT_MS),
  ]);

  const survivors = [...activeProcesses];
  survivors.forEach(process => signalProcess(process, 'SIGKILL'));
  await Promise.all(survivors.map(process => process.exit));
}

function forceStopActiveProcesses() {
  [...activeProcesses].forEach(process => signalProcess(process, 'SIGKILL'));
}

export function createShutdownController({ stop, force }) {
  let stopRequested = false;
  let requestedExitCode = 0;
  let shutdownPromise;
  let signalCount = 0;

  function requestShutdown(exitCode) {
    if (!stopRequested) {
      stopRequested = true;
      requestedExitCode = exitCode;
      shutdownPromise = Promise.resolve().then(stop);
    } else if (exitCode !== 0) {
      requestedExitCode = exitCode;
    }
    return shutdownPromise ?? Promise.resolve();
  }

  function handleSignal() {
    signalCount += 1;
    if (signalCount === 1) return requestShutdown(0);
    force();
    return shutdownPromise ?? Promise.resolve();
  }

  return {
    requestShutdown,
    handleSignal,
    isRequested: () => stopRequested,
    exitCode: () => requestedExitCode,
  };
}

const shutdown = createShutdownController({
  stop: stopActiveProcesses,
  force: forceStopActiveProcesses,
});

async function runInitialBuild(spec) {
  if (shutdown.isRequested()) return;
  console.log(`[dev-server] running ${spec.label}`);
  const managed = spawnManaged(spec);
  const result = await managed.exit;
  if (shutdown.isRequested()) return;
  if (result.error || result.code !== 0 || result.signal) {
    throw new Error(formatProcessExit(spec.label, result));
  }
}

async function runDevServer() {
  const plan = createDevProcessPlan();
  for (const build of plan.initialBuilds) {
    await runInitialBuild(build);
    if (shutdown.isRequested()) return shutdown.exitCode();
  }

  const watchers = plan.watchers.map(spawnManaged);
  const result = await Promise.race(
    watchers.map(async watcher => ({ watcher, result: await watcher.exit })),
  );

  if (shutdown.isRequested()) return shutdown.exitCode();
  console.error(`[dev-server] ${formatProcessExit(result.watcher.label, result.result)}; stopping all processes`);
  return result.result.code && result.result.code > 0 ? result.result.code : 1;
}

async function main() {
  const onSignal = () => void shutdown.handleSignal();
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  let exitCode = 0;
  try {
    exitCode = await runDevServer();
  } catch (error) {
    exitCode = 1;
    if (!shutdown.isRequested()) {
      console.error(`[dev-server] ${error instanceof Error ? error.message : String(error)}`);
    }
  } finally {
    await shutdown.requestShutdown(exitCode);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }

  return exitCode;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
const scriptPath = path.resolve(fileURLToPath(import.meta.url));
if (invokedPath === scriptPath) {
  main().then(code => {
    process.exitCode = code;
  });
}
