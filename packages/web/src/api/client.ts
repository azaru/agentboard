import {
  AgentBoardApiClient,
  AgentBoardApiError,
  type CollaborativeEditSessionDetail,
  type CollaborativeEditSessionPublic,
  type ProjectIntegration,
  type ProjectSummary,
  type RepositoryMapping,
  type RunnerPairingCreated,
  type RunnerRegistration,
} from '@agentboard/api-client';

const TOKEN_KEY = 'agentboard.adminToken';

export interface AuthStore {
  read(): string | null;
  write(token: string): void;
  clear(): void;
}

/** The browser never reads credentials from the URL or localStorage. */
export class SessionStorageAuthStore implements AuthStore {
  read(): string | null {
    try {
      return window.sessionStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  }

  write(token: string): void {
    const normalized = token.trim();
    if (!normalized) throw new Error('An admin token is required');
    window.sessionStorage.setItem(TOKEN_KEY, normalized);
  }

  clear(): void {
    try {
      window.sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // Private browsing can deny storage access. The in-memory auth state still clears.
    }
  }
}

export const authStore = new SessionStorageAuthStore();

export function createApiClient(token: string): AgentBoardApiClient {
  const baseUrl = typeof window === 'undefined' ? '' : window.location.origin;
  return new AgentBoardApiClient(baseUrl, token);
}

export type WebApiClient = AgentBoardApiClient;

export interface ProjectWorkspaceData {
  project: ProjectSummary;
  sessions: CollaborativeEditSessionPublic[];
}

export interface SetupData {
  integrations: ProjectIntegration[];
  runners: RunnerRegistration[];
  repositories: RepositoryMapping[];
}

export type PairingCreated = RunnerPairingCreated;

export function isApiError(error: unknown): error is AgentBoardApiError {
  return error instanceof AgentBoardApiError;
}

export interface UserFacingError {
  message: string;
  status?: number;
  code?: string;
}

export function toUserFacingError(error: unknown, fallback = 'Something went wrong. Try again.'): UserFacingError {
  if (isApiError(error)) {
    return {
      message: error.apiError.message || fallback,
      status: error.status,
      code: error.apiError.code,
    };
  }
  if (error instanceof Error && error.message.trim()) return { message: error.message };
  return { message: fallback };
}

export function isConflictError(error: unknown): boolean {
  return isApiError(error) && (error.status === 409 || error.apiError.code === 'conflict');
}

export type WorkspaceData = CollaborativeEditSessionDetail;
