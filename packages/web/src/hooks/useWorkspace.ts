import { useCallback, useEffect, useState } from 'react';
import type {
  AnswerCollaborativeEditInput,
  ApproveCollaborativeEditInput,
  CollaborativeEditApprovalResult,
} from '@agentboard/contracts';
import type { UserFacingError, WebApiClient, WorkspaceData } from '../api/client.js';
import { isConflictError, toUserFacingError } from '../api/client.js';
import { pollingRequired } from '../view-models/workspace.js';

export interface WorkspaceResource {
  workspace: WorkspaceData | null;
  loading: boolean;
  refreshing: boolean;
  mutating: boolean;
  error: UserFacingError | null;
  conflict: boolean;
  refresh(): Promise<void>;
  answer(input: AnswerCollaborativeEditInput): Promise<void>;
  approve(input: ApproveCollaborativeEditInput): Promise<CollaborativeEditApprovalResult | null>;
}

export function useWorkspace(client: WebApiClient, projectId: string, sessionId: string): WorkspaceResource {
  const [workspace, setWorkspace] = useState<WorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<UserFacingError | null>(null);
  const [conflict, setConflict] = useState(false);

  const refresh = useCallback(async () => {
    setError(null);
    if (workspace === null) setLoading(true);
    else setRefreshing(true);
    try {
      const next = await client.getCollaborativeEditWorkspace(projectId, sessionId);
      setWorkspace(next);
      setConflict(false);
    } catch (reason: unknown) {
      setError(toUserFacingError(reason));
      setConflict(isConflictError(reason));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [client, projectId, sessionId, workspace]);

  useEffect(() => {
    void refresh();
    // Initial load should not depend on the current object identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, projectId, sessionId]);

  useEffect(() => {
    if (!workspace || !pollingRequired(workspace.status)) return;
    const timer = window.setTimeout(() => void refresh(), 5000);
    return () => window.clearTimeout(timer);
  }, [workspace, refresh]);

  const answer = useCallback(async (input: AnswerCollaborativeEditInput) => {
    setMutating(true);
    setError(null);
    setConflict(false);
    try {
      const next = await client.answerCollaborativeEditQuestion(projectId, sessionId, input);
      setWorkspace(next);
    } catch (reason: unknown) {
      setError(toUserFacingError(reason));
      setConflict(isConflictError(reason));
      throw reason;
    } finally {
      setMutating(false);
    }
  }, [client, projectId, sessionId]);

  const approve = useCallback(async (input: ApproveCollaborativeEditInput) => {
    setMutating(true);
    setError(null);
    setConflict(false);
    try {
      const result = await client.approveCollaborativeEdit(projectId, sessionId, input);
      if (result.outcome === 'conflict') {
        setConflict(true);
        await refresh();
      }
      if (result.outcome === 'accepted') {
        setWorkspace((current) => current ? { ...current, status: 'publishing' } : current);
      }
      return result;
    } catch (reason: unknown) {
      setError(toUserFacingError(reason));
      setConflict(isConflictError(reason));
      throw reason;
    } finally {
      setMutating(false);
    }
  }, [client, projectId, sessionId, refresh]);

  return { workspace, loading, refreshing, mutating, error, conflict, refresh, answer, approve };
}
