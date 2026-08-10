import type {
  RunnerCapability,
  RunnerPairingExchangeResult,
} from '@agentboard/contracts';

export interface RunnerPairingApi {
  exchangeRunnerPairing(input: {
    pairingCode: string;
    runnerKey: string;
    name: string;
    runnerVersion: string;
    protocolVersion: string;
    capabilities: RunnerCapability[];
  }): Promise<RunnerPairingExchangeResult>;
}

export interface ProductResetPairingInput {
  pairingCode: string;
  runnerKey: string;
  name: string;
  runnerVersion?: string;
  protocolVersion?: string;
  capabilities?: RunnerCapability[];
}

export interface ProductResetPairingResult {
  runnerId: string;
  runnerKey: string;
  runnerToken: string;
}

/** Exchanges a one-time code and returns the secret once; it never writes it. */
export async function exchangeProductResetRunnerPairing(
  api: RunnerPairingApi,
  input: ProductResetPairingInput,
): Promise<ProductResetPairingResult> {
  const result = await api.exchangeRunnerPairing({
    pairingCode: required(input.pairingCode, 'pairingCode'),
    runnerKey: required(input.runnerKey, 'runnerKey'),
    name: required(input.name, 'name'),
    runnerVersion: input.runnerVersion?.trim() || 'product-reset-runner',
    protocolVersion: input.protocolVersion?.trim() || 'product-reset.v1',
    capabilities: input.capabilities ?? [{
      kind: 'collaborative_edit',
      stages: ['business_refinement', 'technical_resolution'],
    }],
  });
  return {
    runnerId: result.runner.id,
    runnerKey: result.runner.runnerKey,
    runnerToken: result.runnerToken,
  };
}

function required(value: string, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} is required`);
  }
  return value.trim();
}
