import { describe, expect, it } from 'vitest';
import type { WorkflowConfig } from '../config.js';
import {
  claimTransitionTarget,
  evaluateExitRequirement,
  isAutomationPrincipal,
  normalizeTransitionPrincipal,
  shouldMirrorExternalTransition,
  validateDeclaredTransition,
} from './taskTransitions.js';

function workflowConfig(states: WorkflowConfig['states']): WorkflowConfig {
  return {
    name: 'task-transitions-test',
    initialState: Object.keys(states)[0] ?? 'start',
    doneState: 'done',
    states,
  };
}

describe('taskTransitions domain helpers', () => {
  it('normalizes actors and classifies automation principals', () => {
    expect(normalizeTransitionPrincipal('worker-1')).toEqual({ name: 'worker-1' });
    expect(isAutomationPrincipal({ name: 'system' })).toBe(true);
    expect(isAutomationPrincipal({ name: 'github-prs-adapter', role: 'adapter' })).toBe(true);
    expect(isAutomationPrincipal({ name: 'alice', role: 'admin' })).toBe(false);
  });

  it('suppresses external mirroring for provider-originated transitions', () => {
    const task = { externalProvider: 'jira', externalId: 'AB-1' };

    expect(shouldMirrorExternalTransition(task, { name: 'jira-adapter' })).toBe(false);
    expect(shouldMirrorExternalTransition(task, { name: 'jira-sync' })).toBe(false);
    expect(shouldMirrorExternalTransition(task, { name: 'alice' })).toBe(true);
    expect(shouldMirrorExternalTransition({ externalProvider: null, externalId: null }, { name: 'alice' })).toBe(false);
  });

  it('validates declared transitions with existing error messages', () => {
    const config = workflowConfig({
      review: { transitions: ['done'] },
      done: {},
    });

    expect(() => validateDeclaredTransition(config, 'review', 'done')).not.toThrow();
    expect(() => validateDeclaredTransition(config, 'review', 'other'))
      .toThrow("Transition from 'review' to 'other' is not allowed");
  });

  it('fails with the declared-state error when an open state targets an unknown state', () => {
    const config = workflowConfig({
      review: {},
      done: {},
    });

    expect(() => validateDeclaredTransition(config, 'review', 'ghost'))
      .toThrow("State 'ghost' is not declared in project config");
  });

  it('returns the queue claim target when configured', () => {
    const config = workflowConfig({
      'ready-to-develop': { onEnter: { mode: 'queue', claimTo: 'in-progress' } },
      'in-progress': {},
      done: {},
    });

    expect(claimTransitionTarget(config, 'ready-to-develop')).toBe('in-progress');
    expect(claimTransitionTarget(config, 'in-progress')).toBeNull();
  });

  it('blocks automation from leaving human_approve states', () => {
    const config = workflowConfig({
      review: { exit: { requires: 'human_approve', to: 'done' } },
      done: {},
    });

    const decision = evaluateExitRequirement({
      config,
      from: 'review',
      to: 'done',
      principal: { name: 'github-prs-adapter', role: 'adapter' },
    });

    expect(decision).toEqual({
      allowed: false,
      eventType: 'exit.requirement_blocked',
      reason: 'human_approval_required',
      evidence: {
        requirement: 'human_approve',
        principal: { name: 'github-prs-adapter', role: 'adapter' },
      },
      payload: {
        from: 'review',
        to: 'done',
        reason: 'human_approval_required',
        requirement: 'human_approve',
        principal: { name: 'github-prs-adapter', role: 'adapter' },
      },
    });
  });

  it('allows humans to leave human_approve states', () => {
    const config = workflowConfig({
      review: { exit: { requires: 'human_approve', to: 'done' } },
      done: {},
    });

    const decision = evaluateExitRequirement({
      config,
      from: 'review',
      to: 'done',
      principal: { name: 'alice', role: 'admin' },
    });

    expect(decision).toEqual({
      allowed: true,
      eventType: 'exit.requirement_allowed',
      reason: null,
      evidence: {
        requirement: 'human_approve',
        principal: { name: 'alice', role: 'admin' },
      },
      payload: {
        from: 'review',
        to: 'done',
        reason: null,
        requirement: 'human_approve',
        principal: { name: 'alice', role: 'admin' },
      },
    });
  });

  it('reports missing checklist items in the exit requirement decision', () => {
    const config = workflowConfig({
      review: { exit: { requires: { checklist: ['qa', 'docs'] }, to: 'done' } },
      done: {},
    });

    const decision = evaluateExitRequirement({
      config,
      from: 'review',
      to: 'done',
      principal: { name: 'alice', role: 'admin' },
      checkedChecklistItems: ['qa'],
    });

    expect(decision).toEqual({
      allowed: false,
      eventType: 'exit.requirement_blocked',
      reason: 'checklist_incomplete',
      evidence: {
        requirement: 'checklist',
        requiredItems: ['qa', 'docs'],
        checkedItems: ['qa'],
        missingItems: ['docs'],
        principal: { name: 'alice', role: 'admin' },
      },
      payload: {
        from: 'review',
        to: 'done',
        reason: 'checklist_incomplete',
        requirement: 'checklist',
        requiredItems: ['qa', 'docs'],
        checkedItems: ['qa'],
        missingItems: ['docs'],
        principal: { name: 'alice', role: 'admin' },
      },
    });
  });

  it('allows checklist exits once every required item is checked', () => {
    const config = workflowConfig({
      review: { exit: { requires: { checklist: ['qa', 'docs'] }, to: 'done' } },
      done: {},
    });

    const decision = evaluateExitRequirement({
      config,
      from: 'review',
      to: 'done',
      principal: { name: 'alice', role: 'admin' },
      checkedChecklistItems: new Set(['qa', 'docs']),
    });

    expect(decision).toEqual({
      allowed: true,
      eventType: 'exit.requirement_allowed',
      reason: null,
      evidence: {
        requirement: 'checklist',
        requiredItems: ['qa', 'docs'],
        checkedItems: ['qa', 'docs'],
        missingItems: [],
        principal: { name: 'alice', role: 'admin' },
      },
      payload: {
        from: 'review',
        to: 'done',
        reason: null,
        requirement: 'checklist',
        requiredItems: ['qa', 'docs'],
        checkedItems: ['qa', 'docs'],
        missingItems: [],
        principal: { name: 'alice', role: 'admin' },
      },
    });
  });
});
