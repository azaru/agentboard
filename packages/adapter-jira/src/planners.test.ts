import { describe, expect, it } from 'vitest';
import {
  jiraProjectKeyForTask,
  jiraStateOrInitial,
  jiraStatusForLogicalState,
  mappedOrInferredJiraState,
} from './planners.js';

describe('jira planners', () => {
  it('resolves the Jira project key from external task ids', () => {
    expect(jiraProjectKeyForTask({ externalId: 'AB-123' })).toBe('AB');
    expect(jiraProjectKeyForTask({ externalId: null })).toBeNull();
    expect(jiraProjectKeyForTask({ externalId: '' })).toBeNull();
  });

  it('chooses a single Jira status for a logical state', () => {
    expect(jiraStatusForLogicalState({
      statusMap: {
        'Ready for Review': 'review',
      },
    }, 'review')).toBe('Ready for Review');
  });

  it('uses configured status ordering to disambiguate duplicate logical states', () => {
    expect(jiraStatusForLogicalState({
      statusMap: {
        Review: 'review',
        'Ready for Review': 'review',
      },
      statusOrder: ['Ready for Review', 'Review'],
    }, 'review')).toBe('Ready for Review');
  });

  it('infers logical states from status and state names with Jira-style spacing', () => {
    expect(mappedOrInferredJiraState({
      'Ready to develop': 'ready-to-develop',
    }, 'ready to develop')).toBe('ready-to-develop');
    expect(mappedOrInferredJiraState({}, 'Ready to develop', {
      'ready-to-develop': {},
    })).toBe('ready-to-develop');
  });

  it('falls back to the initial state when no mapping can be inferred', () => {
    expect(jiraStateOrInitial({}, 'Unknown', 'intake', {
      review: {},
    })).toBe('intake');
  });
});
