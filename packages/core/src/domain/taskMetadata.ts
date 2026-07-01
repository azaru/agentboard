export interface TaskMetadataAutomationSource {
  provider: string;
  kind: string;
  value: string;
}

export interface TaskMetadataAutomation {
  autoImplement: true;
  source: TaskMetadataAutomationSource;
}

export type TaskMetadata = Record<string, unknown> & {
  automation?: TaskMetadataAutomation;
};

export interface TaskMetadataFilter {
  automation: {
    autoImplement: true;
  };
}

export interface TaskMetadataValidation {
  metadata: TaskMetadata;
  errors: string[];
}

const TASK_METADATA_ALLOWED_KEYS = new Set(['automation']);
const TASK_METADATA_MAX_BYTES = 4096;
const TASK_METADATA_STRING_MAX_LENGTH = 120;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function normalizeMetadataString(
  value: unknown,
  path: string,
  errors: string[],
): string | null {
  if (typeof value !== 'string' || !value.trim()) {
    errors.push(`${path} must be a non-empty string`);
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length > TASK_METADATA_STRING_MAX_LENGTH) {
    errors.push(`${path} must be at most ${TASK_METADATA_STRING_MAX_LENGTH} characters`);
    return null;
  }
  return trimmed;
}

function validateAutomationMetadata(rawValue: unknown, errors: string[]): TaskMetadataAutomation | null {
  const automation = asRecord(rawValue);
  if (!automation) {
    errors.push('metadata.automation must be an object');
    return null;
  }
  if (automation['autoImplement'] !== true) {
    errors.push('metadata.automation.autoImplement must be true');
  }
  const source = asRecord(automation['source']);
  if (!source) {
    errors.push('metadata.automation.source must be an object');
    return null;
  }
  const provider = normalizeMetadataString(source['provider'], 'metadata.automation.source.provider', errors);
  const kind = normalizeMetadataString(source['kind'], 'metadata.automation.source.kind', errors);
  const value = normalizeMetadataString(source['value'], 'metadata.automation.source.value', errors);
  const allowedSourceKeys = new Set(['provider', 'kind', 'value']);
  for (const key of Object.keys(source)) {
    if (!allowedSourceKeys.has(key)) {
      errors.push(`metadata.automation.source.${key} is not an allowed key`);
    }
  }
  const allowedAutomationKeys = new Set(['autoImplement', 'source']);
  for (const key of Object.keys(automation)) {
    if (!allowedAutomationKeys.has(key)) {
      errors.push(`metadata.automation.${key} is not an allowed key`);
    }
  }
  if (automation['autoImplement'] !== true || !provider || !kind || !value) return null;
  return {
    autoImplement: true,
    source: { provider, kind, value },
  };
}

export function normalizeTaskMetadata(value: unknown): TaskMetadataValidation {
  if (value === undefined) return { metadata: {}, errors: [] };
  const record = asRecord(value);
  if (!record) {
    return { metadata: {}, errors: ['metadata must be an object'] };
  }

  const errors: string[] = [];
  const metadata: TaskMetadata = {};
  for (const [key, rawValue] of Object.entries(record)) {
    if (!TASK_METADATA_ALLOWED_KEYS.has(key)) {
      errors.push(`metadata.${key} is not an allowed key`);
      continue;
    }
    if (key === 'automation') {
      const automation = validateAutomationMetadata(rawValue, errors);
      if (automation) metadata.automation = automation;
    }
  }

  const byteLength = Buffer.byteLength(JSON.stringify(metadata), 'utf8');
  if (byteLength > TASK_METADATA_MAX_BYTES) {
    errors.push(`metadata must be at most ${TASK_METADATA_MAX_BYTES} bytes`);
  }
  return { metadata, errors };
}

export function taskMetadataFilterErrors(filter: TaskMetadataFilter | undefined): string[] {
  if (!filter) return [];
  const errors: string[] = [];
  const record = asRecord(filter);
  if (!record) return ['metadata_filter must be an object'];
  for (const key of Object.keys(record)) {
    if (key !== 'automation') errors.push(`metadata_filter.${key} is not an allowed key`);
  }
  if (filter.automation !== undefined) {
    const automation = filter.automation;
    if (!asRecord(automation)) {
      errors.push('metadata_filter.automation must be an object');
    } else {
      for (const key of Object.keys(automation)) {
        if (key !== 'autoImplement') errors.push(`metadata_filter.automation.${key} is not an allowed key`);
      }
      if (automation.autoImplement !== true) {
        errors.push('metadata_filter.automation.autoImplement must be true');
      }
    }
  }
  return errors;
}
