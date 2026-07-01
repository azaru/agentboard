import type { ApiError } from '@agentboard/contracts';

export interface ApiResponse<T> {
  status: number;
  ok: boolean;
  body: T;
}

export interface ApiRequester {
  request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<ApiResponse<T>>;
}

export class AgentBoardApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly apiError: ApiError,
  ) {
    super(apiError.message);
    this.name = 'AgentBoardApiError';
  }
}

export class AgentBoardApiTransport implements ApiRequester {
  constructor(
    private readonly baseUrl: string,
    private readonly token?: string,
  ) {}

  async raw<T>(path: string, options: RequestInit = {}): Promise<ApiResponse<T>> {
    const url = `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string> | undefined),
    };
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    let resp: Response;
    try {
      resp = await fetch(url, { ...options, headers });
    } catch (err) {
      throw new Error(`Network error: ${(err as Error).message}`);
    }

    if (resp.status === 204) {
      return { status: resp.status, ok: resp.ok, body: null as T };
    }

    const text = await resp.text();
    let body: T;
    try {
      body = JSON.parse(text) as T;
    } catch {
      body = text as T;
    }

    return { status: resp.status, ok: resp.ok, body };
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<ApiResponse<T>> {
    return this.raw<T>(path, {
      method,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }
}

export function throwApiResponseError(status: number, body: unknown, fallbackMessage: string): never {
  const apiError = parseApiError(body) ?? { code: 'unknown', message: fallbackMessage };
  throw new AgentBoardApiError(status, apiError);
}

function parseApiError(body: unknown): ApiError | null {
  if (body === null || typeof body !== 'object') return null;
  const error = (body as { error?: unknown }).error;
  if (error === null || typeof error !== 'object') return null;
  const code = (error as { code?: unknown }).code;
  const message = (error as { message?: unknown }).message;
  return typeof code === 'string' && typeof message === 'string'
    ? { code, message }
    : null;
}
