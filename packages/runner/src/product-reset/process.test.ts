import { describe, expect, it } from 'vitest';

import { spawnArgv } from './process.js';

const common = {
  cwd: process.cwd(),
  input: '{"hello":"world"}',
  graceMs: 50,
  maxStdoutBytes: 10_000,
  maxStderrBytes: 10_000,
};

describe('product-reset argv process', () => {
  it('passes stdin to a direct argv process without a shell', async () => {
    const result = await spawnArgv({
      ...common,
      command: process.execPath,
      args: ['-e', "process.stdin.setEncoding('utf8'); let data=''; process.stdin.on('data', c => data += c); process.stdin.on('end', () => process.stdout.write(data));"],
      timeoutMs: 2_000,
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(common.input);
    expect(result.stderr).toBe('');
  });

  it('bounds stdout and terminates a noisy child', async () => {
    const result = await spawnArgv({
      ...common,
      command: process.execPath,
      args: ['-e', "process.stdout.write('x'.repeat(10000000))"],
      timeoutMs: 2_000,
      maxStdoutBytes: 1_024,
    });

    expect(result.outputLimitExceeded).toBe(true);
    expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(1_024);
  });

  it('terminates a command after the timeout', async () => {
    const result = await spawnArgv({
      ...common,
      command: process.execPath,
      args: ['-e', 'setTimeout(() => {}, 10000)'],
      timeoutMs: 50,
    });

    expect(result.timedOut).toBe(true);
    expect(result.exitCode).not.toBe(0);
  });
});
