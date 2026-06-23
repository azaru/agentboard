/**
 * Maps API error envelope codes to CLI exit codes.
 * Keep this stable; user-facing docs are maintained in Confluence.
 */
export const ERROR_CODE_MAP: Record<string, number> = {
  not_found: 3,
  conflict: 4,
  invalid_transition: 5,
  validation_failed: 6,
  bad_request: 2,
  unauthorized: 1,
  forbidden: 1,
};

export function exitCodeFromApiCode(code: string | undefined): number {
  if (!code) return 1;
  return ERROR_CODE_MAP[code] ?? 1;
}
