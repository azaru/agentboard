import { describe, expect, it } from 'vitest';
import { inferTaskType, selectAgentProfileByRouting } from './agentProfileRouting.js';

describe('agent profile routing', () => {
  it('prefers workflow_config task_type over title inference', () => {
    expect(inferTaskType(
      { title: 'Feature: add export', description: 'looks like a feature' },
      { task_type: 'bug' },
    )).toBe('bug');
  });

  it('selects profiles by task type deterministically', () => {
    expect(selectAgentProfileByRouting({
      task: { title: 'Bug: failed checkout', description: '' },
      routing: {
        fallbackAgentProfile: 'codex-cli',
        rules: [
          { taskType: 'feature', agentProfile: 'cursor-cli' },
          { taskType: 'bug', agentProfile: 'claude-code' },
        ],
      },
    })).toEqual({
      agentProfileKey: 'claude-code',
      reason: 'task_type',
      taskType: 'bug',
      ruleIndex: 1,
    });
  });

  it('uses fallback when no task type rule matches', () => {
    expect(selectAgentProfileByRouting({
      task: { title: 'Investigate build setup', description: '' },
      workflowConfig: { task_type: 'chore' },
      routing: {
        fallbackAgentProfile: 'codex-cli',
        rules: [{ taskType: 'bug', agentProfile: 'claude-code' }],
      },
    })).toMatchObject({
      agentProfileKey: 'codex-cli',
      reason: 'fallback',
      taskType: 'chore',
    });
  });
});
