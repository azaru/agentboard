import {
  type CapabilityAdapter,
  type ContextEvidence,
  type DesignDecision,
} from '@agentboard/core';

export const AGENTBOARD_CONTEXT_SOURCE_KEYS = [
  'project.docs',
  'similar_tasks',
  'project.decisions',
] as const;

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function sourceSupported(source: string): boolean {
  return (AGENTBOARD_CONTEXT_SOURCE_KEYS as readonly string[]).includes(source);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
}

function decisionAreas(workflowConfig: unknown): string[] {
  const record = asRecord(workflowConfig);
  const areas = stringArray(record['decision_areas'] ?? record['decisionAreas']);
  return [...new Set(areas.map(area => area.trim()).filter(Boolean))];
}

function renderDecision(decision: DesignDecision): string {
  return [
    `Decision: ${decision.key}`,
    `Status: ${decision.status}`,
    `Type: ${decision.decisionType}`,
    `Areas: ${decision.areaKeys.join(', ') || 'none'}`,
    decision.decidedAt ? `Decided: ${decision.decidedAt.toISOString()}` : undefined,
    '',
    '## Context',
    decision.context || 'No context recorded.',
    '',
    '## Decision',
    decision.decision || 'No decision text recorded.',
    '',
    '## Consequences',
    decision.consequences || 'No consequences recorded.',
    '',
    '## Constraints',
    decision.constraints || 'No constraints recorded.',
  ].filter((line): line is string => line !== undefined).join('\n');
}

function decisionToEvidence(source: string, decision: DesignDecision): ContextEvidence {
  return {
    sourceKey: source,
    provider: 'agentboard-context',
    kind: 'decision',
    id: decision.id,
    title: `${decision.key}: ${decision.title}`,
    content: renderDecision(decision),
    score: decision.status === 'accepted' ? 1 : 0.5,
    metadata: {
      key: decision.key,
      status: decision.status,
      decisionType: decision.decisionType,
      areaKeys: decision.areaKeys,
      confluencePublishKey: decision.confluencePublishKey,
    },
  };
}

export const agentboardContextAdapter: CapabilityAdapter = {
  provider: 'agentboard-context',
  displayName: 'AgentBoard Context',
  kind: 'mixed',
  supportsProjectIntegration: false,
  capabilities: {
    contextSources: {
      sourceKeys: [...AGENTBOARD_CONTEXT_SOURCE_KEYS],
      supports: ({ source }) => sourceSupported(source),
      gather: async ({ runtime, projectId, task, source, query, limit, workflowConfig }) => {
        if (source === 'project.docs') {
          const docs = await runtime.docs.search({ projectId, query, limit });
          return docs.map(doc => ({
            sourceKey: source,
            provider: 'agentboard-context',
            kind: 'documentation',
            id: doc.id,
            title: doc.title,
            url: doc.url,
            content: doc.content,
            score: doc.score,
            metadata: { spaceKey: doc.spaceKey },
          }));
        }

        if (source === 'similar_tasks') {
          return runtime.tasks.findSimilar({ projectId, task, query, limit });
        }

        if (source === 'project.decisions') {
          const decisionsById = new Map<string, DesignDecision>();
          const areas = decisionAreas(workflowConfig);
          if (areas.length > 0) {
            const decisions = await runtime.decisions.search({
              projectId,
              areas,
              status: 'accepted',
              query,
              limit,
            });
            for (const decision of decisions) decisionsById.set(decision.id, decision);
          }
          if (decisionsById.size < limit) {
            const decisions = await runtime.decisions.search({
              projectId,
              status: 'accepted',
              query,
              limit,
            });
            for (const decision of decisions) decisionsById.set(decision.id, decision);
          }
          return [...decisionsById.values()].slice(0, limit).map(decision =>
            decisionToEvidence(source, decision)
          );
        }

        return [];
      },
    },
  },
};
