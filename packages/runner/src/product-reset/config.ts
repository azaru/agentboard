import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';

import {
  RunnerCapabilitySchema,
  type RunnerCapability,
} from '@agentboard/contracts';

export interface ProductResetRunnerConfig {
  url: string;
  projectId: string;
  token: string;
  runnerId: string;
  runnerKey: string;
  runnerName: string;
  runnerVersion: string;
  protocolVersion: string;
  capabilities: RunnerCapability[];
  command: string;
  args: string[];
  pollSeconds: number;
  leaseSeconds: number;
  heartbeatSeconds: number;
  timeoutSeconds: number;
  graceSeconds: number;
  maxStdoutBytes: number;
  maxStderrBytes: number;
  mappings: Record<string, string>;
}

export interface ProductResetPairingConfig {
  url: string;
  runnerKey: string;
  runnerName: string;
  runnerVersion: string;
  protocolVersion: string;
  capabilities: RunnerCapability[];
}

export const DEFAULT_PRODUCT_RESET_CAPABILITIES: RunnerCapability[] = [{
  kind: 'collaborative_edit',
  stages: ['business_refinement', 'technical_resolution'],
}];

const DEFAULTS = {
  pollSeconds: 5,
  leaseSeconds: 300,
  heartbeatSeconds: 30,
  timeoutSeconds: 3_600,
  graceSeconds: 10,
  maxStdoutBytes: 1_000_000,
  maxStderrBytes: 256_000,
  runnerVersion: 'product-reset-runner',
  protocolVersion: 'product-reset.v1',
} as const;

const ALLOWED_KEYS = new Set([
  'url',
  'projectId',
  'token',
  'runnerId',
  'runnerKey',
  'runnerName',
  'runnerVersion',
  'protocolVersion',
  'capabilities',
  'command',
  'args',
  'pollSeconds',
  'leaseSeconds',
  'heartbeatSeconds',
  'timeoutSeconds',
  'graceSeconds',
  'maxStdoutBytes',
  'maxStderrBytes',
  'mappings',
]);

const ALLOWED_PAIRING_KEYS = new Set([
  'url',
  'runnerKey',
  'runnerName',
  'runnerVersion',
  'protocolVersion',
  'capabilities',
]);

export function loadProductResetRunnerConfig(path: string): ProductResetRunnerConfig {
  return parseProductResetRunnerConfig(parseYaml(readFileSync(path, 'utf8')));
}

export function loadProductResetPairingConfig(path: string): ProductResetPairingConfig {
  return parseProductResetPairingConfig(parseYaml(readFileSync(path, 'utf8')));
}

export function parseProductResetPairingConfig(value: unknown): ProductResetPairingConfig {
  const raw = asRecord(value);
  const errors: string[] = [];
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_PAIRING_KEYS.has(key)) errors.push(`unknown pairing config key '${key}'`);
  }
  const url = parseUrl(raw['url'], errors);
  const runnerKey = requiredString(raw['runnerKey'], 'runnerKey', errors);
  const runnerName = optionalString(raw['runnerName']) ?? runnerKey;
  const runnerVersion = optionalString(raw['runnerVersion']) ?? DEFAULTS.runnerVersion;
  const protocolVersion = optionalString(raw['protocolVersion']) ?? DEFAULTS.protocolVersion;
  const capabilities = parseCapabilities(raw['capabilities'], errors);
  if (errors.length > 0) throw new Error(`invalid product-reset pairing config: ${errors.join('; ')}`);
  return { url, runnerKey, runnerName, runnerVersion, protocolVersion, capabilities };
}

export function parseProductResetRunnerConfig(value: unknown): ProductResetRunnerConfig {
  const raw = asRecord(value);
  const errors: string[] = [];
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) errors.push(`unknown product-reset runner config key '${key}'`);
  }

  const url = parseUrl(raw['url'], errors);
  const projectId = requiredString(raw['projectId'], 'projectId', errors);
  const token = parseToken(raw, errors);
  const runnerId = requiredString(raw['runnerId'], 'runnerId', errors);
  const runnerKey = requiredString(raw['runnerKey'], 'runnerKey', errors);
  const runnerName = optionalString(raw['runnerName']) ?? runnerId;
  const runnerVersion = optionalString(raw['runnerVersion']) ?? DEFAULTS.runnerVersion;
  const protocolVersion = optionalString(raw['protocolVersion']) ?? DEFAULTS.protocolVersion;
  const command = requiredString(raw['command'], 'command', errors);
  const args = parseArgs(raw['args'], errors);
  const pollSeconds = positiveNumber(raw['pollSeconds'], 'pollSeconds', DEFAULTS.pollSeconds, errors);
  const leaseSeconds = boundedInteger(raw['leaseSeconds'], 'leaseSeconds', DEFAULTS.leaseSeconds, 30, 3_600, errors);
  const heartbeatSeconds = boundedInteger(raw['heartbeatSeconds'], 'heartbeatSeconds', DEFAULTS.heartbeatSeconds, 1, 3_600, errors);
  const timeoutSeconds = positiveNumber(raw['timeoutSeconds'], 'timeoutSeconds', DEFAULTS.timeoutSeconds, errors);
  const graceSeconds = positiveNumber(raw['graceSeconds'], 'graceSeconds', DEFAULTS.graceSeconds, errors);
  const maxStdoutBytes = boundedInteger(raw['maxStdoutBytes'], 'maxStdoutBytes', DEFAULTS.maxStdoutBytes, 1, 50_000_000, errors);
  const maxStderrBytes = boundedInteger(raw['maxStderrBytes'], 'maxStderrBytes', DEFAULTS.maxStderrBytes, 1, 10_000_000, errors);
  const mappings = parseMappings(raw['mappings'], errors);
  const capabilities = parseCapabilities(raw['capabilities'], errors);

  if (heartbeatSeconds >= leaseSeconds) {
    errors.push('heartbeatSeconds must be less than leaseSeconds');
  }
  if (errors.length > 0) throw new Error(`invalid product-reset runner config: ${errors.join('; ')}`);

  return {
    url,
    projectId,
    token,
    runnerId,
    runnerKey,
    runnerName,
    runnerVersion,
    protocolVersion,
    capabilities,
    command,
    args,
    pollSeconds,
    leaseSeconds,
    heartbeatSeconds,
    timeoutSeconds,
    graceSeconds,
    maxStdoutBytes,
    maxStderrBytes,
    mappings,
  };
}

function parseUrl(value: unknown, errors: string[]): string {
  if (typeof value !== 'string' || !value.trim()) {
    errors.push('url is required and must be a non-empty string');
    return '';
  }
  try {
    const parsed = new URL(value.trim());
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error('unsupported URL');
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    errors.push('url must be an absolute HTTP(S) URL without credentials or query');
    return '';
  }
}

function parseToken(raw: Record<string, unknown>, errors: string[]): string {
  const configured = raw['token'];
  if (configured !== undefined && (typeof configured !== 'string' || !configured.trim())) {
    errors.push('token must be a non-empty string when provided');
    return '';
  }
  const token = typeof configured === 'string' && configured.trim()
    ? configured.trim()
    : process.env.AGENTBOARD_TOKEN?.trim();
  if (!token) errors.push('token is required in config or AGENTBOARD_TOKEN');
  return token ?? '';
}

function requiredString(value: unknown, field: string, errors: string[]): string {
  if (typeof value !== 'string' || !value.trim()) {
    errors.push(`${field} is required and must be a non-empty string`);
    return '';
  }
  return value.trim();
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function parseArgs(value: unknown, errors: string[]): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) {
    errors.push('args must be an array of strings');
    return [];
  }
  return value as string[];
}

function positiveNumber(value: unknown, field: string, fallback: number, errors: string[]): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    errors.push(`${field} must be a positive number`);
    return fallback;
  }
  return value;
}

function boundedInteger(
  value: unknown,
  field: string,
  fallback: number,
  min: number,
  max: number,
  errors: string[],
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    errors.push(`${field} must be an integer between ${min} and ${max}`);
    return fallback;
  }
  return value;
}

function parseMappings(value: unknown, errors: string[]): Record<string, string> {
  if (value === undefined) return {};
  const raw = asRecord(value);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push('mappings must be an object of mappingKey to absolute path');
    return {};
  }
  const mappings: Record<string, string> = {};
  const paths = new Set<string>();
  for (const [mappingKey, path] of Object.entries(raw)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(mappingKey)) {
      errors.push(`mappings key '${mappingKey}' is invalid`);
      continue;
    }
    if (typeof path !== 'string' || !isAbsolute(path)) {
      errors.push(`mappings.${mappingKey} must be an absolute path`);
      continue;
    }
    const normalized = resolve(path);
    if (paths.has(normalized)) errors.push(`mappings path '${normalized}' must be unique`);
    paths.add(normalized);
    mappings[mappingKey] = normalized;
  }
  return mappings;
}

function parseCapabilities(value: unknown, errors: string[]): RunnerCapability[] {
  if (value === undefined) return structuredClone(DEFAULT_PRODUCT_RESET_CAPABILITIES);
  const parsed = RunnerCapabilitySchema.array().min(1).max(10).safeParse(value);
  if (!parsed.success) {
    errors.push('capabilities must be an array');
    return [];
  }
  return parsed.data;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}
