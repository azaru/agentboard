export const CLI_JSON_SCHEMA_VERSION = 1;

export function writeJson(value: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify({
    schemaVersion: CLI_JSON_SCHEMA_VERSION,
    ...value,
  }) + '\n');
}
