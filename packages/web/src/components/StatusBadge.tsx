import type { ReactNode } from 'react';
import type { StatusTone, StatusViewModel } from '../view-models/status.js';

export function StatusBadge({ status, children }: { status: StatusViewModel; children?: ReactNode }) {
  return (
    <span className={`status-badge status-badge--${status.tone}`}>
      <span className="status-badge__dot" aria-hidden="true" />
      {children ?? status.label}
    </span>
  );
}

export function toneLabel(tone: StatusTone): string {
  if (tone === 'success') return 'success';
  if (tone === 'danger') return 'error';
  return 'notice';
}
