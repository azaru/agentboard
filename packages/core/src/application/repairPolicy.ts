export interface RepairDecisionInput {
  verifyGateFailed: boolean;
  repair?: { enabled?: boolean; maxAttempts?: number; agentProfile?: string };
  currentAttempt: number;
}

export type RepairDecision =
  | { action: 'none' }
  | { action: 'create'; nextAttempt: number; maxAttempts: number }
  | { action: 'exhausted'; attempts: number; maxAttempts: number };

export function decideRepair(input: RepairDecisionInput): RepairDecision {
  if (!input.verifyGateFailed || input.repair?.enabled !== true) return { action: 'none' };
  const maxAttempts = input.repair.maxAttempts ?? 3;
  if (input.currentAttempt >= maxAttempts) {
    return { action: 'exhausted', attempts: input.currentAttempt, maxAttempts };
  }
  return { action: 'create', nextAttempt: input.currentAttempt + 1, maxAttempts };
}
