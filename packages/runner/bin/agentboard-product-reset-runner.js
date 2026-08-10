#!/usr/bin/env node
import { pairProductResetRunner, runProductResetRunner } from '../dist/product-reset/entrypoint.js';

const args = process.argv.slice(2);

try {
  if (args[0] === 'pair') {
    const configPath = args[1];
    const pairingCode = args[2] || process.env.AGENTBOARD_PAIRING_CODE;
    if (!configPath) throw new Error('pairing config path is required');
    if (!pairingCode) throw new Error('pairing code is required');
    const result = await pairProductResetRunner(configPath, pairingCode);
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } else {
    const configPath = args[0] || './runner-product-reset.yaml';
    await runProductResetRunner(configPath);
  }
} catch {
  process.stderr.write('[agentboard-product-reset-runner] failed\n');
  process.exitCode = 1;
}
