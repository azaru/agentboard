import { describe, expect, it } from 'vitest';
import { WorkflowDslSchema } from './config.js';

describe('WorkflowDslSchema', () => {
  it('accepts the structural workflow DSL', () => {
    const parsed = WorkflowDslSchema.safeParse({
      name: 'software-team',
      initial_state: 'queued',
      done_state: 'done',
      states: {
        queued: {
          on_enter: {
            mode: 'queue',
            workers: ['agent'],
            claim_to: 'running',
            actions: [
              { type: 'context.prepare', sources: ['task.description'] },
              { type: 'decision.check', mode: 'warn', areas: ['security'] },
            ],
          },
          transitions: ['running'],
        },
        running: {
          on_run_finished: {
            actions: [
              { type: 'artifact.validate', required: ['acceptance.json'], acceptance: ['acceptance.json'] },
            ],
          },
          exit: { to: 'done' },
        },
        done: {},
      },
      policy_gates: {
        require_green_verify: true,
        target_states: ['done'],
      },
    });

    expect(parsed.success).toBe(true);
  });

  it('rejects unknown top-level keys', () => {
    const parsed = WorkflowDslSchema.safeParse({
      name: 'typo',
      initial_state: 'start',
      done_state: 'done',
      states: { start: {}, done: {} },
      typo_key: true,
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0]?.path).toEqual([]);
  });

  it('rejects unknown workflow action keys', () => {
    const parsed = WorkflowDslSchema.safeParse({
      name: 'typo',
      initial_state: 'start',
      done_state: 'done',
      states: {
        start: {
          on_enter: {
            actions: [
              { type: 'artifact.validate', required: ['acceptance.json'], unexpected: true },
            ],
          },
        },
        done: {},
      },
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues[0]?.path).toEqual(['states', 'start', 'on_enter', 'actions', 0]);
  });

  it('rejects removed generic workflow actions', () => {
    const parsed = WorkflowDslSchema.safeParse({
      name: 'removed-actions',
      initial_state: 'start',
      done_state: 'done',
      states: {
        start: {
          on_run_finished: {
            actions: [
              { type: 'artifact.verify' },
              { type: 'documentation.publish', artifacts: ['tech-spec.md'] },
              { type: 'comment.mirror' },
            ],
          },
        },
        done: {},
      },
    });

    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error.issues.some(issue =>
      issue.path.join('.') === 'states.start.on_run_finished.actions.0.type'
      || issue.path.join('.') === 'states.start.on_run_finished.actions.1.type'
      || issue.path.join('.') === 'states.start.on_run_finished.actions.2.type'
    )).toBe(true);
  });
});
