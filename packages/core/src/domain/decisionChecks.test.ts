import { describe, expect, it } from 'vitest';
import type { WorkflowConfig } from '../config.js';
import {
  decisionCheckActionsForExit,
  evaluateDecisionCheck,
  normalizeDecisionCheckAreas,
} from './decisionChecks.js';

describe('decisionChecks domain helpers', () => {
  it('selects decision.check actions from onEnter and onRunFinished', () => {
    const config = workflow({
      review: {
        onEnter: {
          actions: [
            { type: 'context.prepare', sources: ['project.docs'] },
            { type: 'decision.check', areas: ['security'] },
          ],
        },
        onRunFinished: {
          actions: [
            { type: 'decision.check', mode: 'block', areas: ['operations'] },
            { type: 'artifact.validate', required: ['acceptance.json'] },
          ],
        },
      },
      done: {},
    });

    expect(decisionCheckActionsForExit(config, 'review')).toEqual([
      { type: 'decision.check', areas: ['security'] },
      { type: 'decision.check', mode: 'block', areas: ['operations'] },
    ]);
  });

  it('normalizes decision check areas by trimming, deduping, and dropping empties', () => {
    expect(normalizeDecisionCheckAreas([
      ' security ',
      'operations',
      '',
      'security',
      '   ',
      'operations ',
    ])).toEqual(['security', 'operations']);
  });

  it('builds the warning decision payload and defaults mode to warn', () => {
    expect(evaluateDecisionCheck({
      action: { type: 'decision.check', areas: ['security'] },
      from: 'review',
      to: 'done',
      missingAreas: [' security '],
    })).toEqual({
      mode: 'warn',
      eventType: 'decision.check_warning',
      payload: {
        mode: 'warn',
        from: 'review',
        to: 'done',
        missingAreas: ['security'],
        area: 'security',
        reason: 'No accepted design decision covers required areas',
      },
      blocked: false,
      errorMessage: null,
    });
  });

  it('builds the blocking decision payload and exact error message', () => {
    expect(evaluateDecisionCheck({
      action: { type: 'decision.check', mode: 'block', areas: ['security', 'operations'] },
      from: 'backlog',
      to: 'review',
      missingAreas: ['security', 'operations'],
    })).toEqual({
      mode: 'block',
      eventType: 'decision.check_blocked',
      payload: {
        mode: 'block',
        from: 'backlog',
        to: 'review',
        missingAreas: ['security', 'operations'],
        area: 'security',
        reason: 'No accepted design decision covers required areas',
      },
      blocked: true,
      errorMessage:
        "Transition from 'backlog' to 'review' blocked by decision.check: missing accepted ADRs for security, operations",
    });
  });

  it('returns null when there are no missing areas', () => {
    expect(evaluateDecisionCheck({
      action: { type: 'decision.check', mode: 'block', areas: ['security'] },
      from: 'backlog',
      to: 'review',
      missingAreas: [],
    })).toBeNull();
  });
});

function workflow(states: WorkflowConfig['states']): WorkflowConfig {
  return {
    name: 'decision-checks-domain-test',
    initialState: Object.keys(states)[0] ?? 'review',
    doneState: 'done',
    states,
  };
}
