/**
 * Maps API error envelope codes to CLI exit codes.
 * Keep this stable; user-facing docs are maintained in Confluence.
 */
export const ERROR_CODE_MAP: Record<string, number> = {
  not_found: 3,
  conflict: 4,
  claim_taken: 4,
  invalid_transition: 5,
  validation_failed: 6,
  verification_failed: 7,
  missing_project: 2,
  unauthorized: 8,
  forbidden: 9,
  lease_lost: 10,
  bad_request: 2,
};

export const VERIFICATION_FAILED_EXIT_CODE = ERROR_CODE_MAP['verification_failed'];

export function exitCodeFromApiCode(code: string | undefined): number {
  if (!code) return 1;
  return ERROR_CODE_MAP[code] ?? 1;
}
