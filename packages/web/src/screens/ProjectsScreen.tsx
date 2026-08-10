import { useEffect, useState } from 'react';
import type { ProjectSummary } from '@agentboard/contracts';
import { EmptyState, ErrorState, InlineNotice, LoadingState } from '../components/Feedback.js';
import { Field, TextInput } from '../components/Field.js';
import { Panel } from '../components/Panel.js';
import { navigate, useNavigate } from '../hooks/useRoute.js';
import { useProjects } from '../hooks/useProjectData.js';
import { toUserFacingError, type UserFacingError, type WebApiClient } from '../api/client.js';
import { projectRoute, sessionsRoute, setupRoute } from '../view-models/router.js';

export function ProjectsScreen({ client }: { client: WebApiClient }) {
  const projects = useProjects(client);
  const go = useNavigate();
  const [showCreate, setShowCreate] = useState(false);

  useEffect(() => {
    if (projects.data?.length === 0) setShowCreate(true);
  }, [projects.data]);

  return (
    <div className="content-column content-column--wide">
      <div className="page-heading page-heading--hero">
        <div>
          <div className="eyebrow">Your control plane</div>
          <h1>Projects</h1>
          <p>Choose a project to review collaborative Jira edits or connect its customer runner.</p>
        </div>
        <div className="page-heading__actions">
          <button className="button button--secondary" type="button" onClick={projects.reload}>Refresh</button>
          <button className="button button--primary" type="button" onClick={() => setShowCreate((visible) => !visible)}>
            {showCreate ? 'Close' : 'New project'}
          </button>
        </div>
      </div>
      {projects.loading ? <LoadingState label="Loading projects…" /> : null}
      {projects.error ? <ErrorState message={projects.error.message} onRetry={projects.reload} /> : null}
      {showCreate ? <CreateProjectPanel client={client} onCreated={(projectId) => navigate(setupRoute(projectId))} /> : null}
      {!projects.loading && !projects.error && projects.data?.length === 0 && !showCreate ? (
        <EmptyState
          title="No projects yet"
          message="Create a project to connect Jira, Confluence, GitHub, and your customer runner."
          action={<button className="button button--primary" type="button" onClick={() => setShowCreate(true)}>Create a project</button>}
        />
      ) : null}
      {projects.data && projects.data.length > 0 ? (
        <div className="project-grid">
          {projects.data.map((project) => <ProjectCard key={project.id} project={project} onOpen={() => go(sessionsRoute(project.id))} />)}
        </div>
      ) : null}
      <Panel title="What happens here?" eyebrow="The MVP loop" className="panel--quiet">
        <div className="principles-grid">
          <div><span className="principle-number">01</span><strong>Ground</strong><span>The paired runner reads Jira, Confluence and mapped repositories locally.</span></div>
          <div><span className="principle-number">02</span><strong>Collaborate</strong><span>Questions and answers stay in this workspace, not in Jira comments.</span></div>
          <div><span className="principle-number">03</span><strong>Approve</strong><span>Only your approved Jira patch is published, with a revision check.</span></div>
        </div>
      </Panel>
    </div>
  );
}

function CreateProjectPanel({ client, onCreated }: { client: WebApiClient; onCreated: (projectId: string) => void }) {
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<UserFacingError | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedName = name.trim();
    if (!normalizedName) {
      setError({ message: 'Enter a project name.' });
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const result = await client.createProject({ name: normalizedName });
      onCreated(result.project.id);
    } catch (reason: unknown) {
      setError(toUserFacingError(reason, 'We could not create this project. Try again.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Panel title="Create a project" eyebrow="Start your control plane" className="panel--accent">
      {error ? <InlineNotice tone="error">{error.message}</InlineNotice> : null}
      <form className="form-grid" onSubmit={submit}>
        <Field label="Project name" hint="Use a name your team will recognize in AgentBoard." required>
          <TextInput
            autoFocus
            type="text"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (error) setError(null);
            }}
            placeholder="Acme platform"
            required
            disabled={submitting}
          />
        </Field>
        <div className="form-actions">
          <button className="button button--primary" type="submit" disabled={submitting}>
            {submitting ? 'Creating…' : 'Create project'}
          </button>
        </div>
      </form>
    </Panel>
  );
}

function ProjectCard({ project, onOpen }: { project: ProjectSummary; onOpen: () => void }) {
  return (
    <button type="button" className="project-card" onClick={onOpen}>
      <span className="project-card__icon" aria-hidden="true">{project.name.slice(0, 1).toUpperCase()}</span>
      <span className="project-card__body"><strong>{project.name}</strong><span>{project.slug}</span></span>
      <span className="project-card__arrow" aria-hidden="true">↗</span>
    </button>
  );
}
