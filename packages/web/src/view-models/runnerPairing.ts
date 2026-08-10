export interface RunnerPairingOnboardingInput {
  agentBoardOrigin: string;
  projectId: string;
  runnerName: string;
  mappingKeys: readonly string[];
}

export interface RunnerPairingOnboarding {
  runnerKey: string;
  pairingConfig: string;
  pairingCommand: string;
  runtimeConfig: string;
  runtimeCommand: string;
}

const DEFAULT_RUNNER_NAME = 'Customer runner';
const DEFAULT_RUNNER_KEY = 'customer-runner';

/**
 * Builds the client-side handoff shown after an administrator creates a
 * pairing. It deliberately contains placeholders for the one-time code,
 * runner token/id and local checkout paths; none of those values belong in
 * the control plane or browser storage.
 */
export function buildRunnerPairingOnboarding(
  input: RunnerPairingOnboardingInput,
): RunnerPairingOnboarding {
  const origin = normalizeOrigin(input.agentBoardOrigin);
  const runnerName = input.runnerName.trim() || DEFAULT_RUNNER_NAME;
  const runnerKey = runnerKeyFromName(runnerName);
  const mappingKeys = uniqueNonEmpty(input.mappingKeys);

  return {
    runnerKey,
    pairingConfig: [
      `url: ${yamlString(origin)}`,
      `runnerKey: ${yamlString(runnerKey)}`,
      `runnerName: ${yamlString(runnerName)}`,
    ].join('\n'),
    pairingCommand: [
      "AGENTBOARD_PAIRING_CODE='<ONE_TIME_PAIRING_CODE>' \\",
      '  agentboard-product-reset-runner pair ./runner-product-reset-pairing.yaml',
    ].join('\n'),
    runtimeConfig: [
      `url: ${yamlString(origin)}`,
      `projectId: ${yamlString(input.projectId.trim())}`,
      'runnerId: "<RUNNER_ID_FROM_PAIR_OUTPUT>"',
      `runnerKey: ${yamlString(runnerKey)}`,
      `runnerName: ${yamlString(runnerName)}`,
      'command: "/absolute/path/to/your-agent"',
      'args: []',
      'mappings:',
      ...mappingEntries(mappingKeys),
    ].join('\n'),
    runtimeCommand: [
      "export AGENTBOARD_TOKEN='<RUNNER_TOKEN_FROM_PAIR_OUTPUT>'",
      'agentboard-product-reset-runner ./runner-product-reset.yaml',
    ].join('\n'),
  };
}

export function runnerKeyFromName(name: string): string {
  const key = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return key || DEFAULT_RUNNER_KEY;
}

function normalizeOrigin(value: string): string {
  return new URL(value).origin;
}

function uniqueNonEmpty(values: readonly string[]): string[] {
  return [...new Set(values.map(value => value.trim()).filter(Boolean))];
}

function mappingEntries(mappingKeys: readonly string[]): string[] {
  if (mappingKeys.length === 0) {
    return ['  "<MAPPING_KEY_FROM_SETUP>": "/absolute/path/to/local/clone"'];
  }
  return mappingKeys.map((mappingKey, index) => (
    `  ${yamlString(mappingKey)}: ${yamlString(`/absolute/path/to/local/clone-${pathToken(mappingKey, index)}`)}`
  ));
}

function pathToken(mappingKey: string, index: number): string {
  const token = mappingKey
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return token || String(index + 1);
}

function yamlString(value: string): string {
  return JSON.stringify(value);
}
