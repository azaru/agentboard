import type {
  CollaborativeEditSessionStatus,
  ExecutionSessionStatus,
  RunnerRegistration,
} from '@agentboard/contracts';

export type StatusTone = 'neutral' | 'info' | 'warning' | 'success' | 'danger';

export interface StatusViewModel {
  label: string;
  tone: StatusTone;
  busy: boolean;
}

const statusMap: Record<CollaborativeEditSessionStatus, StatusViewModel> = {
  queued: { label: 'Queued', tone: 'neutral', busy: true },
  agent_working: { label: 'Agent working', tone: 'info', busy: true },
  needs_human: { label: 'Needs your input', tone: 'warning', busy: false },
  draft_ready: { label: 'Draft ready', tone: 'success', busy: false },
  publishing: { label: 'Publishing to Jira', tone: 'info', busy: true },
  completed: { label: 'Completed', tone: 'success', busy: false },
  failed: { label: 'Failed', tone: 'danger', busy: false },
};

export const executionStatusMap: Record<ExecutionSessionStatus, StatusViewModel> = {
  queued: { label: 'Queued', tone: 'neutral', busy: true },
  running: { label: 'Running', tone: 'info', busy: true },
  verifying: { label: 'Verifying', tone: 'info', busy: true },
  completed: { label: 'Completed', tone: 'success', busy: false },
  failed: { label: 'Failed', tone: 'danger', busy: false },
};

export function statusViewModel(status: CollaborativeEditSessionStatus): StatusViewModel {
  return statusMap[status];
}

export function runnerStatusViewModel(status: RunnerRegistration['status']): StatusViewModel {
  if (status === 'active') return { label: 'Online', tone: 'success', busy: false };
  if (status === 'offline') return { label: 'Offline', tone: 'warning', busy: false };
  return { label: 'Revoked', tone: 'danger', busy: false };
}
