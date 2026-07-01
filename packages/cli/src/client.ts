import { AgentBoardApiClient, AgentBoardApiError } from '@agentboard/api-client';
import type { ApiError } from '@agentboard/contracts';
import { exitCodeFromApiCode } from './exitCode.js';
import { writeJson } from './json.js';

export interface Config {
  url: string;
  token: string | undefined;
  worker: string;
  project: string | undefined;
  json: boolean;
}

/**
 * Thrown when the server returns an error envelope.
 */
export class ApiResponseError extends Error {
  constructor(
    public readonly apiError: ApiError,
    public readonly exitCode: number,
  ) {
    super(apiError.message);
    this.name = 'ApiResponseError';
  }
}

export class CliError extends Error {
  constructor(
    public readonly apiError: ApiError,
    public readonly exitCode: number,
  ) {
    super(apiError.message);
    this.name = 'CliError';
  }
}

export async function apiFetch(
  config: Config,
  path: string,
  options: RequestInit = {},
): Promise<unknown> {
  const client = new AgentBoardApiClient(config.url, config.token);
  const res = await client.raw<unknown>(path, options);
  if (res.status === 204) {
    return null;
  }

  if (!res.ok) {
    if (res.body === null || typeof res.body !== 'object') {
      throw new Error(`HTTP ${res.status}: ${String(res.body)}`);
    }
    const errBody = res.body as { error?: ApiError };
    const apiError = errBody.error ?? { code: 'unknown', message: `HTTP ${res.status}` };
    throw new ApiResponseError(apiError, exitCodeFromApiCode(apiError.code));
  }

  return res.body;
}

export function apiClient(config: Config): AgentBoardApiClient {
  return new AgentBoardApiClient(config.url, config.token);
}

export function requireProject(config: Config): string {
  if (!config.project) {
    throw new CliError({
      code: 'missing_project',
      message: '--project/AGENTBOARD_PROJECT is required',
    }, exitCodeFromApiCode('missing_project'));
  }
  return config.project;
}

export function printError(config: Config, err: unknown): void {
  if (config.json) {
    const apiError = apiErrorFromUnknown(err);
    if (apiError) {
      writeJson({ error: apiError });
    } else {
      writeJson({ error: { code: 'error', message: String(err) } });
    }
  } else {
    const apiError = apiErrorFromUnknown(err);
    if (apiError) {
      process.stderr.write(`Error [${apiError.code}]: ${apiError.message}\n`);
    } else {
      process.stderr.write(`Error: ${String(err)}\n`);
    }
  }
}

export function getExitCode(err: unknown): number {
  if (err instanceof ApiResponseError) {
    return err.exitCode;
  }
  if (err instanceof CliError) {
    return err.exitCode;
  }
  if (err instanceof AgentBoardApiError) {
    return exitCodeFromApiCode(err.apiError.code);
  }
  return 1;
}

function apiErrorFromUnknown(err: unknown): ApiError | null {
  if (err instanceof ApiResponseError) return err.apiError;
  if (err instanceof CliError) return err.apiError;
  if (err instanceof AgentBoardApiError) return err.apiError;
  return null;
}
