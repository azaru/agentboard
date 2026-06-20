import { spawn } from 'node:child_process';

function spawnProcess(command, args) {
  return spawn(command, args, {
    stdio: 'inherit',
    env: process.env,
  });
}

const build = spawnProcess('pnpm', ['build:watch']);
const server = spawnProcess('node', [
  '--env-file=.env',
  '--watch',
  'packages/server/dist/main.js',
]);

let stopping = false;

function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  if (!build.killed) build.kill('SIGTERM');
  if (!server.killed) server.kill('SIGTERM');
  process.exitCode = code;
}

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));

for (const child of [build, server]) {
  child.on('error', (err) => {
    console.error(err);
    stopAll(1);
  });

  child.on('exit', (code, signal) => {
    if (stopping) return;
    if (code !== 0) {
      console.error(`dev process exited: ${signal ?? code}`);
      stopAll(code ?? 1);
    }
  });
}
