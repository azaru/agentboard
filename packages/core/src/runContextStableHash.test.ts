import { describe, expect, it } from 'vitest';
import {
  stableContextHash,
  stableWorkflowConfig,
  type StableContextHashInput,
} from './runContextStableHash.js';

describe('stableContextHash', () => {
  it('is unaffected by new comments because comments are not part of the stable input', () => {
    const beforeComment = stableContextHash(input());
    const afterComment = stableContextHash(input());

    expect(afterComment).toBe(beforeComment);
  });

  it('changes when a context doc version or content changes', () => {
    const original = stableContextHash(input());
    const changedVersion = stableContextHash(input({
      contextDocs: [{ ...contextDoc(), version: 2 }],
    }));
    const changedContent = stableContextHash(input({
      contextDocs: [{ ...contextDoc(), content: 'Updated stable facts' }],
    }));

    expect(changedVersion).not.toBe(original);
    expect(changedContent).not.toBe(original);
  });

  it('ignores resume metadata while preserving the rest of workflow config', () => {
    const original = stableContextHash(input({
      workflowConfig: { audience: 'business', resume_from: 'run-a', clarification_thread_id: 'thread-a' },
    }));
    const resumedAgain = stableContextHash(input({
      workflowConfig: { audience: 'business', resume_from: 'run-b', clarification_thread_id: 'thread-b' },
    }));
    const changedAudience = stableContextHash(input({
      workflowConfig: { audience: 'technical', resume_from: 'run-b', clarification_thread_id: 'thread-b' },
    }));

    expect(stableWorkflowConfig({ a: 1, resume_from: 'run-a', clarification_thread_id: 'thread-a' })).toEqual({ a: 1 });
    expect(resumedAgain).toBe(original);
    expect(changedAudience).not.toBe(original);
  });
});

function input(overrides: Partial<StableContextHashInput> = {}): StableContextHashInput {
  return {
    task: {
      title: 'Clarify billing workflow',
      description: 'Need clearer acceptance criteria',
      state: 'clarify-business',
    },
    contextDocs: [contextDoc()],
    sourceKeys: ['project.docs', 'project.decisions'],
    decisionAreas: ['billing'],
    workflowConfig: { audience: 'business' },
    agentProfileSnapshot: {
      id: 'profile-1',
      key: 'business-clarifier',
      name: 'Business Clarifier',
      capability: 'clarify',
      capabilities: ['clarify'],
      executorType: 'remote_worker',
      executorKey: 'codex',
      executorConfig: {},
      promptTemplate: '',
      modelConfig: { contextBudgetTokens: 4000 },
    },
    sourceState: {
      documentation: [{ id: 'doc-1', version_number: 3, body_hash: 'doc-hash' }],
      decisions: [{ id: 'decision-1', key: 'ADR-1', content_hash: 'decision-hash' }],
      documentationSync: [{ integration_id: 'integration-1', cursor: 'cursor-1' }],
    },
    ...overrides,
  };
}

function contextDoc() {
  return {
    name: 'requirements.md',
    version: 1,
    content: 'Stable facts',
    createdBy: 'alice',
    createdAt: new Date('2026-06-29T10:00:00Z'),
  };
}
