import type {
  CapabilityAdapter,
  CommentMirrorPlanner,
} from '@agentboard/core';

export function commentMirrorPlanners(adapters: CapabilityAdapter[]): CommentMirrorPlanner[] {
  return adapters.flatMap(adapter => {
    const comments = adapter.capabilities.comments;
    return comments ? [{ provider: adapter.provider, canMirror: comments.canMirror }] : [];
  });
}
