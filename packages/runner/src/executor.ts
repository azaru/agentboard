import { spawn } from 'node:child_process';

export const OUTPUT_TAIL_LINES = 50;
type RetainedBuffer = Buffer<ArrayBufferLike>;

export interface RunCommandOptions {
  command: string;
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
  graceMs: number;
  maxOutputBytes: number;
  signal?: AbortSignal;
}

export interface CommandResult {
  exitCode: number;
  stdoutTail: string;
  stderrTail: string;
  timedOut: boolean;
  cancelled: boolean;
  truncated: boolean;
}

function tailLines(buffer: RetainedBuffer): string {
  const text = buffer.toString('utf8');
  const lines = text.split('\n');
  if (lines.length <= OUTPUT_TAIL_LINES) return text;
  return lines.slice(-OUTPUT_TAIL_LINES).join('\n');
}

function appendTail(current: RetainedBuffer, chunk: Buffer, maxOutputBytes: number): { buffer: RetainedBuffer; truncated: boolean } {
  if (maxOutputBytes <= 0) {
    return { buffer: Buffer.alloc(0), truncated: chunk.length > 0 || current.length > 0 };
  }

  const combined = Buffer.concat([current, chunk]);
  if (combined.length <= maxOutputBytes) {
    return { buffer: combined, truncated: false };
  }
  return { buffer: combined.subarray(combined.length - maxOutputBytes), truncated: true };
}

export async function runCommand(opts: RunCommandOptions): Promise<CommandResult> {
  if (opts.signal?.aborted) {
    return {
      exitCode: 1,
      stdoutTail: '',
      stderrTail: '',
      timedOut: false,
      cancelled: true,
      truncated: false,
    };
  }

  return new Promise<CommandResult>((resolve) => {
    let stdout: RetainedBuffer = Buffer.alloc(0);
    let stderr: RetainedBuffer = Buffer.alloc(0);
    let timedOut = false;
    let cancelled = false;
    let truncated = false;
    let settled = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const child = spawn('sh', ['-c', opts.command], {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });

    function killGroup(sig: NodeJS.Signals): void {
      try {
        if (child.pid === undefined) throw new Error('missing child pid');
        process.kill(-child.pid, sig);
      } catch {
        try {
          child.kill(sig);
        } catch {
          // best effort
        }
      }
    }

    function startTermination(): void {
      killGroup('SIGTERM');
      if (killTimer) clearTimeout(killTimer);
      killTimer = setTimeout(() => {
        killGroup('SIGKILL');
      }, opts.graceMs);
    }

    function cleanup(): void {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      opts.signal?.removeEventListener('abort', onAbort);
    }

    function finish(exitCode: number): void {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        exitCode,
        stdoutTail: tailLines(stdout),
        stderrTail: tailLines(stderr),
        timedOut,
        cancelled,
        truncated,
      });
    }

    function onAbort(): void {
      cancelled = true;
      startTermination();
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      const result = appendTail(stdout, chunk, opts.maxOutputBytes);
      stdout = result.buffer;
      truncated = truncated || result.truncated;
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      const result = appendTail(stderr, chunk, opts.maxOutputBytes);
      stderr = result.buffer;
      truncated = truncated || result.truncated;
    });

    child.on('close', (code: number | null) => {
      finish(code ?? 1);
    });

    child.on('error', () => {
      finish(1);
    });

    timeoutTimer = setTimeout(() => {
      timedOut = true;
      startTermination();
    }, opts.timeoutMs);

    opts.signal?.addEventListener('abort', onAbort, { once: true });
  });
}
