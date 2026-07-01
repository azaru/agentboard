import { describe, expect, it } from 'vitest';
import {
  contextSourcesForWorkflow,
  isBuiltInContextSource,
} from './contextOrchestrator.js';

describe('context source helpers', () => {
  it('reads unique context sources from workflow config', () => {
    expect(contextSourcesForWorkflow({
      context_sources: [
        'task.description',
        'project.docs',
        'project.docs',
        'similar_tasks',
        '',
        42,
      ],
    })).toEqual(['task.description', 'project.docs', 'similar_tasks']);
  });

  it('treats task description and context docs as built-ins', () => {
    expect(isBuiltInContextSource('task.description')).toBe(true);
    expect(isBuiltInContextSource('context.refined-spec')).toBe(true);
    expect(isBuiltInContextSource('project.docs')).toBe(false);
    expect(isBuiltInContextSource('similar_tasks')).toBe(false);
  });
});
