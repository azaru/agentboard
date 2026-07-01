import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
        output_contract:
          - business objective
          - users/stakeholders
          - user stories
          - in scope
          - expected behavior
          - non-goals
          - acceptance criteria
          - business plan
          - inferred answers/evidence
          - assumptions
          - rejected interpretations
          - residual risks/questions
    on_run_finished:
      actions:
        - type: artifact.validate
          required: [refined-spec.md]
    exit:
      to: clarify-technical
    clarify_sla:
      warn_after: 2d
      escalate_after: 5d
      notify:
        comment: true

  clarify-technical:
    on_enter:
      run_workflow: clarify
      workflow_config:
        audience: technical
        output_artifacts: [tech-spec.md, acceptance.json]
        output_artifact: tech-spec.md
    on_run_finished:
      actions:
        - type: artifact.validate
          required: [tech-spec.md, acceptance.json]
          acceptance: [acceptance.json]
    exit:
      to: ready-to-develop

  ready-to-develop:
    on_enter:
      mode: queue
      workers: [human, agent]
      claim_to: in-progress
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
  it('parses the checked-in software-team template without removed artifacts', () => {
    const yaml = readFileSync(resolve(process.cwd(), 'templates/software-team.yaml'), 'utf8');
    expect(yaml).not.toContain('technical-scope.json');

    const result = parseConfig(yaml);

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.config?.states['clarify-technical']?.onRunFinished?.actions).toEqual([
      {
        type: 'artifact.validate',
        required: ['tech-spec.md', 'acceptance.json'],
        acceptance: ['acceptance.json'],
      },
    ]);
  });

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
    expect(cfg.states['clarify-business']?.onEnter?.workflowConfig?.['output_contract']).toEqual([
      'business objective',
      'users/stakeholders',
      'user stories',
      'in scope',
      'expected behavior',
      'non-goals',
      'acceptance criteria',
      'business plan',
      'inferred answers/evidence',
      'assumptions',
      'rejected interpretations',
      'residual risks/questions',
    ]);
    expect(cfg.states['clarify-business']?.onEnter?.actions?.[0]).toEqual({
      type: 'context.prepare',
      sources: ['task.description', 'project.docs', 'similar_tasks', 'project.decisions'],
    });
    expect(cfg.states['clarify-business']?.onRunFinished?.actions?.[0]).toEqual({
      type: 'artifact.validate',
      required: ['refined-spec.md'],
    });
    expect(cfg.states['clarify-business']?.onRunFinished?.actions).toHaveLength(1);
    expect(cfg.states['clarify-business']?.exit).toEqual({ to: 'clarify-technical' });
    expect(cfg.states['clarify-business']?.clarifySla).toEqual({
      warnAfter: '2d',
      escalateAfter: '5d',
      notify: { comment: true },
    });
    expect(cfg.states['clarify-technical']?.onRunFinished?.actions?.[0]).toEqual({
      type: 'artifact.validate',
      required: ['tech-spec.md', 'acceptance.json'],
      acceptance: ['acceptance.json'],
    });
    expect(cfg.states['clarify-technical']?.exit).toEqual({ to: 'ready-to-develop' });
    expect(cfg.states['ready-to-develop']?.onEnter?.mode).toBe('queue');
    expect(cfg.states['ready-to-develop']?.onEnter?.workers).toEqual(['human', 'agent']);
    expect(cfg.states['ready-to-develop']?.onEnter?.claimTo).toBe('in-progress');
    expect(cfg.adapters?.jira?.project).toBe('AB');
    expect(cfg.adapters?.jira?.statusMap?.['Backlog']).toBe('intake');
  });

  it('errors on YAML parse error', () => {
    const result = parseConfig('{ invalid: yaml: here:');
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.startsWith('YAML parse error'))).toBe(true);
  });

  it('rejects agent_profile_routing on the workflow surface', () => {
    const result = parseConfig(`
name: routed
initial_state: ready
done_state: done
states:
  ready:
    on_enter:
      run_workflow: implement
      agent_profile: codex-cli
      agent_profile_routing:
        fallback_agent_profile: codex-cli
        rules:
          - task_type: bug
            agent_profile: claude-code
          - task_types: [feature, enhancement]
            agent_profile: cursor-cli
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(error => error.includes('agent_profile_routing'))).toBe(true);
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

  it('parses artifact.validate with acceptance artifacts', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    on_run_finished:
      actions:
        - type: artifact.validate
          required: [tech-spec.md, acceptance.json]
          acceptance: [acceptance.json]
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(true);
    expect(result.config?.states.start?.onRunFinished?.actions?.[0]).toEqual({
      type: 'artifact.validate',
      required: ['tech-spec.md', 'acceptance.json'],
      acceptance: ['acceptance.json'],
    });
  });

  it('rejects technical-scope output artifacts', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    on_enter:
      run_workflow: clarify
      workflow_config:
        output_artifacts: [tech-spec.md, technical-scope.json, acceptance.json]
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e =>
      e.includes('technical-scope.json')
      && e.includes('acceptance.json')
    )).toBe(true);
  });

  it('rejects technical-scope validation requirements', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    on_run_finished:
      actions:
        - type: artifact.validate
          required: [tech-spec.md, technical-scope.json]
          acceptance: [technical-scope.json]
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e =>
      e.includes('artifact.validate')
      && e.includes('technical-scope.json')
    )).toBe(true);
  });

  it('parses decision.check block mode while keeping warn as the default', () => {
    const legacy = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    on_enter:
      actions:
        - type: decision.check
          areas: [security]
    transitions: [done]
  done: {}
`);
    expect(legacy.valid).toBe(true);
    expect(legacy.config?.states.start?.onEnter?.actions?.[0]).toEqual({
      type: 'decision.check',
      areas: ['security'],
    });

    const blocking = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    on_enter:
      actions:
        - type: decision.check
          mode: block
          areas: [security]
    transitions: [done]
  done: {}
`);
    expect(blocking.valid).toBe(true);
    expect(blocking.config?.states.start?.onEnter?.actions?.[0]).toEqual({
      type: 'decision.check',
      mode: 'block',
      areas: ['security'],
    });
  });

  it('rejects blocking decision.check without areas', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    on_enter:
      actions:
        - type: decision.check
          mode: block
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('decision.check') && e.includes('requires at least one area'))).toBe(true);
  });

  it('rejects unknown keys in artifact.validate actions', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    on_run_finished:
      actions:
        - type: artifact.validate
          required: [tech-spec.md]
          unknown_key: true
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('unknown_key') || e.includes('Unrecognized'))).toBe(true);
  });

  it('rejects removed artifact.verify actions', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    on_run_finished:
      actions:
        - type: artifact.verify
          required: false
          acceptance: acceptance.json
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e =>
      e.includes('states.start.on_run_finished.actions.0.type')
      && e.includes('Invalid')
    )).toBe(true);
  });

  it('rejects removed documentation.publish actions', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    on_run_finished:
      actions:
        - type: documentation.publish
          artifacts: [tech-spec.md]
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e =>
      e.includes('states.start.on_run_finished.actions.0.type')
      && e.includes('Invalid')
    )).toBe(true);
  });

  it('parses repair config to camelCase', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    repair:
      enabled: true
      max_attempts: 2
      agent_profile: repair-agent
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(true);
    expect(result.config?.states.start?.repair).toEqual({
      enabled: true,
      maxAttempts: 2,
      agentProfile: 'repair-agent',
    });
  });

  it('rejects repair max_attempts 0', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    repair:
      enabled: true
      max_attempts: 0
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('max_attempts'))).toBe(true);
  });

  it('rejects repair max_attempts -1', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    repair:
      enabled: true
      max_attempts: -1
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('max_attempts'))).toBe(true);
  });

  it('rejects unknown keys in repair config', () => {
    const result = parseConfig(`
name: test
initial_state: start
done_state: done
states:
  start:
    repair:
      enabled: true
      unknown_key: true
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes('unknown_key') || e.includes('Unrecognized'))).toBe(true);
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

  it('errors when claim_to is used outside queue mode', () => {
    const result = parseConfig(`
name: test
initial_state: ready
done_state: done
states:
  ready:
    on_enter:
      claim_to: in-progress
    transitions: [in-progress]
  in-progress:
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes("on_enter.claim_to requires mode: queue"))).toBe(true);
  });

  it('errors when claim_to references an undeclared state', () => {
    const result = parseConfig(`
name: test
initial_state: ready
done_state: done
states:
  ready:
    on_enter:
      mode: queue
      workers: [agent]
      claim_to: ghost
    transitions: [done]
  done: {}
`);
    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes("on_enter.claim_to 'ghost'"))).toBe(true);
  });

  it('parses explicit policy gates without introducing a generic DSL', () => {
    const result = parseConfig(`
name: test
initial_state: review
done_state: done
policy_gates:
  require_green_verify: true
  require_human_approval: true
  target_states: [done]
states:
  review:
    transitions: [done]
  done: {}
`);

    expect(result.valid).toBe(true);
    expect(result.config?.policyGates).toEqual({
      requireGreenVerify: true,
      requireHumanApproval: true,
      targetStates: ['done'],
    });
  });

  it('errors when policy gate target states are undeclared', () => {
    const result = parseConfig(`
name: test
initial_state: review
done_state: done
policy_gates:
  require_green_verify: true
  target_states: [released]
states:
  review:
    transitions: [done]
  done: {}
`);

    expect(result.valid).toBe(false);
    expect(result.errors.some(e => e.includes("policy_gates.target_states: 'released'"))).toBe(true);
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
