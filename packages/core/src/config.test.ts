import { describe, it, expect } from 'vitest';
import { parseConfig, allowedTransitions } from './config.js';
import type { WorkflowConfig } from './config.js';

const EXAMPLE_YAML = `
name: software-team
initial_state: intake
done_state: done

states:
  intake:
    transitions: [clarify-business]

  clarify-business:
    on_enter:
      actions:
        - type: context.prepare
          sources: [task.description, project.docs, similar_tasks, project.decisions]
        - type: decision.check
          areas: [context, workflow-actions, adapters]
      run_workflow: clarify
      agent_profile: business-clarifier
      workflow_config:
        audience: business
        context_sources: [task.description, project.docs, similar_tasks]
        output_artifact: refined-spec.md
    on_run_finished:
      actions:
        - type: artifact.validate
          required: [refined-spec.md]
        - type: documentation.publish
          artifacts: [refined-spec.md]
    exit:
      requires: human_approve
      to: clarify-technical

  clarify-technical:
    on_enter:
      run_workflow: clarify
      workflow_config:
        audience: technical
        output_artifact: tech-spec.md
    exit:
      requires: human_approve
      to: ready-to-develop

  ready-to-develop:
    on_enter:
      mode: queue
      workers: [human, agent]
    transitions: [in-progress]

  in-progress:
    transitions: [review, ready-to-develop]

  review:
    transitions: [done, in-progress]

  done: {}

adapters:
  jira:
    project: AB
    status_map:
      "Backlog": intake
      "Clarify (Business)": clarify-business
      "Clarify (Tech)": clarify-technical
      "Ready for Dev": ready-to-develop
      "In Progress": in-progress
      "In Review": review
      "Done": done
`;

describe('parseConfig', () => {
  it('parses the representative workflow YAML', () => {
    const result = parseConfig(EXAMPLE_YAML);
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
    expect(result.config).toBeDefined();
    const cfg = result.config!;
    expect(cfg.name).toBe('software-team');
    expect(cfg.initialState).toBe('intake');
    expect(cfg.doneState).toBe('done');
    expect(Object.keys(cfg.states)).toHaveLength(7);
    // Verify camelCase mapping
    expect(cfg.states['clarify-business']?.onEnter?.runWorkflow).toBe('clarify');
    expect(cfg.states['clarify-business']?.onEnter?.agentProfile).toBe('business-clarifier');
    expect(cfg.states['clarify-business']?.onEnter?.workflowConfig?.['audience']).toBe('business');
    expect(cfg.states['clarify-business']?.onEnter?.actions?.[0]).toEqual({
      type: 'context.prepare',
      sources: ['task.description', 'project.docs', 'similar_tasks', 'project.decisions'],
    });
    expect(cfg.states['clarify-business']?.onRunFinished?.actions?.[0]).toEqual({
      type: 'artifact.validate',
      required: ['refined-spec.md'],
    });
    expect(cfg.states['ready-to-develop']?.onEnter?.mode).toBe('queue');
    expect(cfg.states['ready-to-develop']?.onEnter?.workers).toEqual(['human', 'agent']);
    expect(cfg.adapters?.jira?.project).toBe('AB');
    expect(cfg.adapters?.jira?.statusMap?.['Backlog']).toBe('intake');
  });

  it('errors on YAML parse error', () => {
    const result = parseConfig('{ invalid: yaml: here:');
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.startsWith('YAML parse error'))).toBe(true);
  });

  it('errors on unknown top-level key (typo protection)', () => {
    const result = parseConfig(`
name: test
initial_state: a
done_state: b
states:
  a:
    transitions: [b]
  b: {}
typo_key: something
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('typo_key') || e.includes('Unrecognized'))).toBe(true);
  });

  it('errors on unknown workflow action type', () => {
    const result = parseConfig(`
name: test
initial_state: a
done_state: b
states:
  a:
    on_enter:
      actions:
        - type: typo.action
    transitions: [b]
  b: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('actions') || e.includes('Invalid'))).toBe(true);
  });

  it('errors on undeclared initial_state', () => {
    const result = parseConfig(`
name: test
initial_state: nonexistent
done_state: done
states:
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('initial_state') && e.includes('nonexistent'))).toBe(true);
  });

  it('errors on undeclared done_state', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: nonexistent
states:
  start: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('done_state') && e.includes('nonexistent'))).toBe(true);
  });

  it('errors on undeclared exit.to target', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    exit:
      to: ghost
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes("exit.to") && e.includes('ghost'))).toBe(true);
  });

  it('errors on undeclared transition target', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    transitions: [ghost]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('ghost'))).toBe(true);
  });

  it('errors on mode:queue without workers', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    on_enter:
      mode: queue
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('workers'))).toBe(true);
  });

  it('errors on run_workflow + mode:queue conflict', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    on_enter:
      run_workflow: foo
      mode: queue
      workers: [human]
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('run_workflow') && e.includes('queue'))).toBe(true);
  });

  it('errors on unreachable state (closed graph)', () => {
    // orphan has an outbound transition so it's not "open", but nothing leads to it
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    transitions: [done]
  done:
    transitions: [start]
  orphan:
    transitions: [done]
`);
    // done and start both have outbound, orphan has outbound → no open states
    // orphan is not reachable from start → should be an error
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('unreachable') || e.includes('orphan'))).toBe(true);
  });

  it('errors on no path from initial_state to done_state', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    transitions: [middle]
  middle: {}
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('done_state') || e.includes('No path'))).toBe(true);
  });

  it('warns about exit.requires without exit.to', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    exit:
      requires: human_approve
    transitions: [done]
  done: {}
`);
    expect(result.warnings.some(w => w.includes('exit.requires'))).toBe(true);
  });

  it('errors on status_map value referencing undeclared state', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    transitions: [done]
  done: {}
adapters:
  jira:
    project: AB
    status_map:
      "Todo": ghost
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('ghost'))).toBe(true);
  });
});

describe('allowedTransitions', () => {
  const config: WorkflowConfig = {
    name: 'test',
    initialState: 'a',
    doneState: 'c',
    states: {
      a: { exit: { to: 'b' }, transitions: ['c'] },
      b: { transitions: ['c'] },
      c: {},
    },
  };

  it('returns exit.to + transitions', () => {
    const result = allowedTransitions(config, 'a');
    expect(result).not.toBe('any');
    expect(result as string[]).toContain('b');
    expect(result as string[]).toContain('c');
  });

  it('returns only transitions when no exit.to', () => {
    const result = allowedTransitions(config, 'b');
    expect(result).not.toBe('any');
    expect(result as string[]).toEqual(['c']);
  });

  it('returns "any" for open state (no exit.to, no transitions)', () => {
    const result = allowedTransitions(config, 'c');
    expect(result).toBe('any');
  });

  it('returns "any" for unknown state', () => {
    const result = allowedTransitions(config, 'nonexistent');
    expect(result).toBe('any');
  });
});
