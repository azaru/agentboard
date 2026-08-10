import type { RunnerCapability } from '@agentboard/contracts';

export function capabilityAllows(
  scopes: readonly string[],
  primitive: 'collaborative_edit' | 'execution',
): boolean {
  return scopes.length > 0 && scopes.includes(primitive);
}

export function runnerCapabilityAllows(
  capabilities: readonly RunnerCapability[],
  primitive: 'collaborative_edit' | 'execution',
  stage: string,
): boolean {
  return capabilities.some(capability =>
    capability.kind === primitive && capability.stages.some(candidate => candidate === stage));
}
