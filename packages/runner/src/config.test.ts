import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { validate } from './config.js';

describe('validate()', () => {
  const validInput = {
    url: 'http://localhost:4000',
    token: 'ab_abc123',
    worker: 'runner-1',
    repo: '/path/to/repo',
    worktrees: '/tmp/worktrees',
    workflows: {
      'implement-ticket': { command: 'echo hello' },
    },
  };

  beforeEach(() => {
    delete process.env.AGENTBOARD_TOKEN;
  });

  afterEach(() => {
    delete process.env.AGENTBOARD_TOKEN;
  });

  it('accepts a valid config', () => {
    const cfg = validate(validInput);
    expect(cfg.url).toBe('http://localhost:4000');
    expect(cfg.token).toBe('ab_abc123');
    expect(cfg.worker).toBe('runner-1');
    expect(cfg.poll_interval_seconds).toBe(5);
    expect(cfg.max_parallel).toBe(1);
    expect(cfg.workflows['implement-ticket'].command).toBe('echo hello');
  });

  it('applies defaults for poll_interval_seconds and max_parallel', () => {
    const cfg = validate(validInput);
    expect(cfg.poll_interval_seconds).toBe(5);
    expect(cfg.max_parallel).toBe(1);
  });

  it('respects explicit poll_interval_seconds and max_parallel', () => {
    const cfg = validate({ ...validInput, poll_interval_seconds: 10, max_parallel: 3 });
    expect(cfg.poll_interval_seconds).toBe(10);
    expect(cfg.max_parallel).toBe(3);
  });

  it('throws when url is missing', () => {
    const { url: _url, ...rest } = validInput;
    expect(() => validate(rest)).toThrow(/url is required/);
  });

  it('throws when worker is missing', () => {
    const { worker: _w, ...rest } = validInput;
    expect(() => validate(rest)).toThrow(/worker is required/);
  });

  it('throws when repo is missing', () => {
    const { repo: _r, ...rest } = validInput;
    expect(() => validate(rest)).toThrow(/repo is required/);
  });

  it('throws when worktrees is missing', () => {
    const { worktrees: _wt, ...rest } = validInput;
    expect(() => validate(rest)).toThrow(/worktrees is required/);
  });

  it('throws when workflows is missing', () => {
    const { workflows: _wf, ...rest } = validInput;
    expect(() => validate(rest)).toThrow(/workflows is required/);
  });

  it('throws when a workflow has no command', () => {
    expect(() =>
      validate({ ...validInput, workflows: { test: { command: '' } } }),
    ).toThrow(/command is required/);
  });

  it('throws when token is missing and AGENTBOARD_TOKEN is not set', () => {
    const { token: _t, ...rest } = validInput;
    expect(() => validate(rest)).toThrow(/token is required/);
  });

  it('AGENTBOARD_TOKEN env overrides yaml token', () => {
    process.env.AGENTBOARD_TOKEN = 'env_token_xyz';
    const cfg = validate(validInput);
    expect(cfg.token).toBe('env_token_xyz');
  });

  it('AGENTBOARD_TOKEN satisfies token requirement when yaml token absent', () => {
    process.env.AGENTBOARD_TOKEN = 'env_only_token';
    const { token: _t, ...rest } = validInput;
    const cfg = validate(rest);
    expect(cfg.token).toBe('env_only_token');
  });

  it('throws when top-level value is not an object', () => {
    expect(() => validate('string')).toThrow(/must be a YAML object/);
    expect(() => validate(null)).toThrow(/must be a YAML object/);
    expect(() => validate(42)).toThrow(/must be a YAML object/);
  });

  it('throws when poll_interval_seconds is negative', () => {
    expect(() => validate({ ...validInput, poll_interval_seconds: -1 })).toThrow(
      /poll_interval_seconds must be a positive number/,
    );
  });

  it('throws when max_parallel is zero', () => {
    expect(() => validate({ ...validInput, max_parallel: 0 })).toThrow(
      /max_parallel must be a positive integer/,
    );
  });
});
