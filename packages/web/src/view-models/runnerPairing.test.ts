import { describe, expect, it } from 'vitest';

import {
  buildRunnerPairingOnboarding,
  runnerKeyFromName,
} from './runnerPairing.js';

describe('runner pairing onboarding view model', () => {
  it('builds a same-origin pairing and runtime handoff without secrets or local paths', () => {
    const onboarding = buildRunnerPairingOnboarding({
      agentBoardOrigin: 'https://agentboard.example.test/ui/',
      projectId: 'project-1',
      runnerName: 'Production EU runner',
      mappingKeys: ['payments', 'docs'],
    });

    expect(onboarding.runnerKey).toBe('production-eu-runner');
    expect(onboarding.pairingConfig).toBe([
      'url: "https://agentboard.example.test"',
      'runnerKey: "production-eu-runner"',
      'runnerName: "Production EU runner"',
    ].join('\n'));
    expect(onboarding.pairingCommand).toContain('AGENTBOARD_PAIRING_CODE=\'<ONE_TIME_PAIRING_CODE>\'');
    expect(onboarding.runtimeConfig).toContain('projectId: "project-1"');
    expect(onboarding.runtimeConfig).toContain('runnerId: "<RUNNER_ID_FROM_PAIR_OUTPUT>"');
    expect(onboarding.runtimeConfig).toContain('"payments": "/absolute/path/to/local/clone-payments"');
    expect(onboarding.runtimeConfig).toContain('"docs": "/absolute/path/to/local/clone-docs"');
    expect(onboarding.runtimeCommand).toContain('AGENTBOARD_TOKEN=\'<RUNNER_TOKEN_FROM_PAIR_OUTPUT>\'');
    expect(onboarding.runtimeConfig).not.toContain('ONE_TIME_PAIRING_CODE');
    expect(onboarding.runtimeConfig).not.toContain('RUNNER_TOKEN');
  });

  it('uses safe placeholders when repositories are not registered yet', () => {
    const onboarding = buildRunnerPairingOnboarding({
      agentBoardOrigin: 'http://localhost:4000',
      projectId: 'project-2',
      runnerName: '   ',
      mappingKeys: ['payments', 'payments', '  '],
    });

    expect(onboarding.runnerKey).toBe('customer-runner');
    expect(onboarding.runtimeConfig).toContain('runnerName: "Customer runner"');
    expect(onboarding.runtimeConfig).toContain('"payments": "/absolute/path/to/local/clone-payments"');
    expect(onboarding.runtimeConfig).not.toContain('<MAPPING_KEY_FROM_SETUP>');

    const empty = buildRunnerPairingOnboarding({
      agentBoardOrigin: 'http://localhost:4000',
      projectId: 'project-2',
      runnerName: 'Customer runner',
      mappingKeys: [],
    });
    expect(empty.runtimeConfig).toContain('"<MAPPING_KEY_FROM_SETUP>": "/absolute/path/to/local/clone"');
  });

  it('derives stable runner keys from names', () => {
    expect(runnerKeyFromName('  Runner / EU #1  ')).toBe('runner-eu-1');
    expect(runnerKeyFromName('---')).toBe('customer-runner');
  });
});
