import { useEffect, useMemo, useState } from 'react';
import type { ProjectSummary } from '@agentboard/contracts';
import { authStore, createApiClient, type WebApiClient } from './api/client.js';
import { AppShell } from './components/AppShell.js';
import { ErrorState, LoadingState } from './components/Feedback.js';
import { useAsyncResource } from './hooks/useAsyncResource.js';
import { useAppRoute, useNavigate } from './hooks/useRoute.js';
import { AuthScreen } from './screens/AuthScreen.js';
import { CollaborativeEditsScreen } from './screens/CollaborativeEditsScreen.js';
import { ProjectsScreen } from './screens/ProjectsScreen.js';
import { SetupScreen } from './screens/SetupScreen.js';
import { WorkspaceScreen } from './screens/WorkspaceScreen.js';
import { projectRoute, sessionsRoute, type AppRoute } from './view-models/router.js';

export function App() {
  const [token, setToken] = useState(() => authStore.read());
  const route = useAppRoute();
  const client = useMemo(() => token ? createApiClient(token) : null, [token]);
  if (!token || !client) {
    return <AuthScreen onAuthenticated={(nextToken) => { authStore.write(nextToken); setToken(nextToken); }} />;
  }
  const logout = () => { authStore.clear(); setToken(null); };
  if (route.kind === 'projects') return <AppShell onLogout={logout}><ProjectsScreen client={client} /></AppShell>;
  if (route.kind === 'not-found') return <AppShell onLogout={logout}><NotFoundScreen path={route.path} /></AppShell>;
  return <ProjectFrame client={client} route={route} onLogout={logout} />;
}

function ProjectFrame({ client, route, onLogout }: { client: WebApiClient; route: Exclude<AppRoute, { kind: 'projects' | 'not-found' }>; onLogout: () => void }) {
  const projectResource = useAsyncResource(() => client.getProject(route.projectId), [client, route.projectId]);
  if (projectResource.loading || (projectResource.data && projectResource.data.id !== route.projectId && projectResource.data.slug !== route.projectId)) return <AppShell onLogout={onLogout}><LoadingState label="Loading project…" /></AppShell>;
  if (projectResource.error) return <AppShell project={projectResource.data ?? undefined} onLogout={onLogout}><ErrorState message={projectResource.error.message} onRetry={projectResource.reload} /></AppShell>;
  if (!projectResource.data) return <AppShell onLogout={onLogout}><ErrorState message="This project is unavailable." onRetry={projectResource.reload} /></AppShell>;
  return <AppShell project={projectResource.data} onLogout={onLogout}><ProjectRoute client={client} project={projectResource.data} route={route} /></AppShell>;
}

function ProjectRoute({ client, project, route }: { client: WebApiClient; project: ProjectSummary; route: Exclude<AppRoute, { kind: 'projects' | 'not-found' }>; }) {
  if (route.kind === 'workspace') return <WorkspaceScreen client={client} projectId={project.id} sessionId={route.sessionId} />;
  if (route.kind === 'setup') return <SetupScreen client={client} projectId={project.id} />;
  if (route.kind === 'project') return <RedirectToSessions projectId={project.id} />;
  return <CollaborativeEditsScreen client={client} projectId={project.id} />;
}

function RedirectToSessions({ projectId }: { projectId: string }) {
  const navigate = useNavigate();
  useEffect(() => navigate(sessionsRoute(projectId)), [navigate, projectId]);
  return <LoadingState label="Opening collaborative edits…" />;
}

function NotFoundScreen({ path }: { path: string }) {
  const navigate = useNavigate();
  return <div className="centered-state"><h1>That workspace does not exist</h1><p className="muted">No AgentBoard route matches <code>{path}</code>.</p><button type="button" className="button button--primary" onClick={() => navigate(projectRoute())}>Back to projects</button></div>;
}
