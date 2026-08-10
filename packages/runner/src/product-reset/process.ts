import { spawn } from 'node:child_process';

export interface SpawnArgvOptions {
  command: string;
  args: string[];
  cwd: string;
  input: string;
  timeoutMs: number;
  graceMs: number;
  maxStdoutBytes: number;
  maxStderrBytes: number;
  signal?: AbortSignal;
}

export interface SpawnArgvResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  cancelled: boolean;
  outputLimitExceeded: boolean;
}

type ByteBuffer = Buffer<ArrayBufferLike>;

/**
 * Executes argv directly, never through a shell. Output is bounded while the
 * child is alive; exceeding either bound terminates its process group.
 */
export async function spawnArgv(options: SpawnArgvOptions): Promise<SpawnArgvResult> {
  if (options.signal?.aborted) {
    return cancelledResult();
  }

  return new Promise<SpawnArgvResult>((resolve) => {
    let stdout: ByteBuffer = Buffer.alloc(0);
    let stderr: ByteBuffer = Buffer.alloc(0);
    let timedOut = false;
    let cancelled = false;
    let outputLimitExceeded = false;
    let settled = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: safeChildEnvironment(),
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
      shell: false,
    });

    function killGroup(signal: NodeJS.Signals): void {
      try {
        if (child.pid === undefined) throw new Error('missing child pid');
        process.kill(-child.pid, signal);
      } catch {
        try {
          child.kill(signal);
        } catch {
          // best effort; close/error will settle the result
        }
      }
    }

    function terminate(): void {
      killGroup('SIGTERM');
      if (killTimer) clearTimeout(killTimer);
      killTimer = setTimeout(() => killGroup('SIGKILL'), options.graceMs);
    }

    function cleanup(): void {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      options.signal?.removeEventListener('abort', onAbort);
    }

    function finish(exitCode: number): void {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        exitCode,
        stdout: stdout.toString('utf8'),
        stderr: stderr.toString('utf8'),
        timedOut,
        cancelled,
        outputLimitExceeded,
      });
    }

    function onAbort(): void {
      cancelled = true;
      terminate();
    }

    function appendOutput(current: ByteBuffer, chunk: Buffer, maxBytes: number): ByteBuffer {
      if (current.length >= maxBytes) {
        outputLimitExceeded = true;
        return current;
      }
      const remaining = maxBytes - current.length;
      if (chunk.length > remaining) {
        outputLimitExceeded = true;
        return Buffer.concat([current, chunk.subarray(0, remaining)]);
      }
      return Buffer.concat([current, chunk]);
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      const wasLimited = outputLimitExceeded;
      stdout = appendOutput(stdout, chunk, options.maxStdoutBytes);
      if (outputLimitExceeded && !wasLimited) terminate();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      const wasLimited = outputLimitExceeded;
      stderr = appendOutput(stderr, chunk, options.maxStderrBytes);
      if (outputLimitExceeded && !wasLimited) terminate();
    });
    child.on('close', (code: number | null) => finish(code ?? 1));
    child.on('error', () => finish(1));

    child.stdin?.on('error', () => {
      // A child that exits before consuming stdin is still classified by its
      // exit code/output; stdin errors must not leak a body into the runner.
    });
    child.stdin?.end(options.input);

    timeoutTimer = setTimeout(() => {
      timedOut = true;
      terminate();
    }, options.timeoutMs);
    options.signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function safeChildEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.AGENTBOARD_TOKEN;
  delete env.AGENTBOARD_RUNNER_TOKEN;
  delete env.AGENTBOARD_PAIRING_CODE;
  return env;
}

function cancelledResult(): SpawnArgvResult {
  return {
    exitCode: 1,
    stdout: '',
    stderr: '',
    timedOut: false,
    cancelled: true,
    outputLimitExceeded: false,
  };
}
