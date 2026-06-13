import { exitCodeFromApiCode } from './exitCode.js';

export interface ApiError {
  code: string;
  message: string;
}

export interface Config {
  url: string;
  token: string | undefined;
  worker: string;
  board: string | undefined;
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

export async function apiFetch(
  config: Config,
  path: string,
  options: RequestInit = {},
): Promise<unknown> {
  const url = `${config.url}${path}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (config.token) {
    headers['Authorization'] = `Bearer ${config.token}`;
  }

  let res: Response;
  try {
    res = await fetch(url, { ...options, headers });
  } catch (err) {
    throw new Error(`Network error: ${(err as Error).message}`);
  }

  // 204 No Content
  if (res.status === 204) {
    return null;
  }

  const text = await res.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text}`);
    }
    return text;
  }

  if (!res.ok) {
    const errBody = body as { error?: ApiError };
    const apiError = errBody.error ?? { code: 'unknown', message: `HTTP ${res.status}` };
    throw new ApiResponseError(apiError, exitCodeFromApiCode(apiError.code));
  }

  return body;
}

export function printError(config: Config, err: unknown): void {
  if (config.json) {
    if (err instanceof ApiResponseError) {
      process.stdout.write(JSON.stringify({ error: err.apiError }) + '\n');
    } else {
      process.stdout.write(
        JSON.stringify({ error: { code: 'error', message: String(err) } }) + '\n',
      );
    }
  } else {
    if (err instanceof ApiResponseError) {
      process.stderr.write(`Error [${err.apiError.code}]: ${err.apiError.message}\n`);
    } else {
      process.stderr.write(`Error: ${String(err)}\n`);
    }
  }
}

export function getExitCode(err: unknown): number {
  if (err instanceof ApiResponseError) {
    return err.exitCode;
  }
  return 1;
}
