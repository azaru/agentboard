import type { ReactNode } from 'react';
import type { ProjectSummary } from '@agentboard/contracts';
import { navigate } from '../hooks/useRoute.js';
import { projectRoute, sessionsRoute, setupRoute } from '../view-models/router.js';

export function AppShell({
  project,
  children,
  onLogout,
}: {
  project?: ProjectSummary;
  children: ReactNode;
  onLogout: () => void;
}) {
  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="brand" type="button" onClick={() => navigate(projectRoute())} aria-label="AgentBoard projects">
          <span className="brand__mark" aria-hidden="true">A</span>
          <span>AgentBoard</span>
        </button>
        {project ? (
          <div className="topbar__project" title={project.name}>
            <span className="topbar__divider" aria-hidden="true" />
            <span>{project.name}</span>
            <span className="topbar__slug">{project.slug}</span>
          </div>
        ) : null}
        <div className="topbar__spacer" />
        <span className="control-plane-label"><span className="live-dot" aria-hidden="true" />Control plane</span>
        <button className="button button--ghost button--small" type="button" onClick={onLogout}>Sign out</button>
      </header>
      {project ? (
        <nav className="project-nav" aria-label="Project navigation">
          <button type="button" onClick={() => navigate(sessionsRoute(project.id))}>Collaborative edits</button>
          <button type="button" onClick={() => navigate(setupRoute(project.id))}>Setup</button>
        </nav>
      ) : null}
      <main className="page-content">{children}</main>
    </div>
  );
}
