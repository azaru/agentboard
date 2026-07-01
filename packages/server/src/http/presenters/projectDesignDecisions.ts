import {
  DesignDecisionSchema,
  type DesignDecision,
} from '@agentboard/contracts';
import type { DesignDecision as CoreDesignDecision } from '@agentboard/core';

function isoDate(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

export function toDesignDecisionDto(decision: CoreDesignDecision): DesignDecision {
  return DesignDecisionSchema.parse({
    id: decision.id,
    projectId: decision.projectId,
    integrationId: decision.integrationId,
    externalId: decision.externalId,
    key: decision.key,
    title: decision.title,
    status: decision.status,
    decisionType: decision.decisionType,
    areaKeys: decision.areaKeys,
    context: decision.context,
    decision: decision.decision,
    consequences: decision.consequences,
    constraints: decision.constraints,
    supersedesKey: decision.supersedesKey,
    sourceLinks: decision.sourceLinks,
    confluencePublishKey: decision.confluencePublishKey,
    sourceUrl: decision.sourceUrl,
    sourceVersionNumber: decision.sourceVersionNumber,
    sourceUpdatedAt: isoDate(decision.sourceUpdatedAt),
    lastSyncedAt: isoDate(decision.lastSyncedAt),
    contentHash: decision.contentHash,
    deletedAt: isoDate(decision.deletedAt),
    decidedAt: isoDate(decision.decidedAt),
    lastVerifiedAt: isoDate(decision.lastVerifiedAt),
    createdBy: decision.createdBy,
    updatedBy: decision.updatedBy,
    createdAt: decision.createdAt.toISOString(),
    updatedAt: decision.updatedAt.toISOString(),
  });
}

export function toDesignDecisionDtos(decisions: CoreDesignDecision[]): DesignDecision[] {
  return decisions.map(toDesignDecisionDto);
}
