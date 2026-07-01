import {
  AgentProfileSchema,
  type AgentProfile,
} from '@agentboard/contracts';
import type { AgentProfile as CoreAgentProfile } from '@agentboard/core';

export function toAgentProfileDto(profile: CoreAgentProfile): AgentProfile {
  return AgentProfileSchema.parse({
    id: profile.id,
    projectId: profile.projectId,
    key: profile.key,
    name: profile.name,
    capability: profile.capability,
    capabilities: profile.capabilities,
    executorKey: profile.executorKey,
    executorConfig: profile.executorConfig,
    promptTemplate: profile.promptTemplate,
    modelConfig: profile.modelConfig,
    enabled: profile.enabled,
    createdAt: profile.createdAt.toISOString(),
    updatedAt: profile.updatedAt.toISOString(),
  });
}

export function toAgentProfileDtos(profiles: CoreAgentProfile[]): AgentProfile[] {
  return profiles.map(toAgentProfileDto);
}
