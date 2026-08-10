import { useState } from 'react';
import type { ProjectIntegration } from '@agentboard/contracts';
import { EmptyState } from '../../components/Feedback.js';
import { Panel } from '../../components/Panel.js';
import type { UserFacingError, WebApiClient } from '../../api/client.js';
import { toUserFacingError } from '../../api/client.js';
import { SUPPORTED_PROVIDERS, type SupportedProvider } from '../../view-models/providerSetup.js';
import { IntegrationForm } from './IntegrationForm.js';
import type { IntegrationPanelProps, SetupPanelFeedback } from './types.js';

export function IntegrationPanel({ client, projectId, integrations, onDone, onError }: IntegrationPanelProps) {
  const [showForm, setShowForm] = useState(false);
  const integrationContent = integrations.length > 0
    ? <IntegrationList integrations={integrations} client={client} projectId={projectId} onDone={onDone} onError={onError} />
    : <EmptyState
      title="No provider connections"
      message="Connect Jira, Confluence and GitHub through the existing project integration API."
      action={<button type="button" className="button button--secondary" onClick={() => setShowForm(true)}>Add connection</button>}
    />;

  return (
    <Panel title="Provider connections" eyebrow="Jira · Confluence · GitHub">
      <div className="integration-intro">
        <p>
          Connect directly with the credentials each provider requires. Credentials are sent only to the same-origin API, encrypted server-side with <code>AGENTBOARD_CREDENTIALS_KEY</code>, and never returned to this UI. No vault reference is resolved here.
        </p>
        <button className="button button--secondary" type="button" onClick={() => setShowForm((visible) => !visible)}>
          {showForm ? 'Close' : 'Add connection'}
        </button>
      </div>
      {integrationContent}
      {showForm ? (
        <IntegrationForm
          client={client}
          projectId={projectId}
          onDone={(text) => {
            setShowForm(false);
            onDone(text);
          }}
          onError={onError}
        />
      ) : null}
    </Panel>
  );
}

function IntegrationList({ integrations, client, projectId, onDone, onError }: IntegrationPanelProps) {
  return (
    <div className="integration-grid">
      {integrations.map((integration) => (
        <IntegrationCard
          key={integration.id}
          integration={integration}
          client={client}
          projectId={projectId}
          onDone={onDone}
          onError={onError}
        />
      ))}
    </div>
  );
}

interface IntegrationCardProps extends SetupPanelFeedback {
  client: WebApiClient;
  projectId: string;
  integration: ProjectIntegration;
}

function IntegrationCard({ integration, client, projectId, onDone, onError }: IntegrationCardProps) {
  const [busy, setBusy] = useState(false);
  const summary = integrationSummary(integration);

  async function toggle() {
    setBusy(true);
    try {
      await client.updateProjectIntegration(projectId, integration.id, {
        enabled: !integration.enabled,
      });
      const action = integration.enabled ? 'disabled' : 'enabled';
      onDone(`${integration.name || integration.provider} ${action}.`);
    } catch (reason: unknown) {
      onError(toUserFacingError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="integration-card">
      <div className="integration-card__top">
        <span className={`provider-icon provider-icon--${providerClass(integration.provider)}`}>
          {providerLabel(integration.provider)}
        </span>
        <span className={`state-text state-text--${integration.enabled ? 'success' : 'muted'}`}>
          {integration.enabled ? 'Connected' : 'Disabled'}
        </span>
      </div>
      <strong>{integration.name || integration.provider}</strong>
      <span className="integration-card__meta">
        {integration.hasCredentials ? 'Credentials available' : 'Credentials not configured'}
      </span>
      {summary ? <span className="integration-card__meta">{summary}</span> : null}
      <div className="integration-card__footer">
        <span className="integration-card__meta">Provider: {integration.provider}</span>
        <button className="button button--ghost button--small" type="button" onClick={() => void toggle()} disabled={busy}>
          {integration.enabled ? 'Disable' : 'Enable'}
        </button>
      </div>
    </div>
  );
}

function integrationSummary(integration: ProjectIntegration): string | null {
  const config = integration.config;
  if (integration.provider === 'jira' && typeof config['projectKey'] === 'string') {
    return `Jira project ${config['projectKey']}`;
  }
  if (integration.provider === 'confluence' && Array.isArray(config['readThroughPages'])) {
    const count = config['readThroughPages'].length;
    return `${count} context page${count === 1 ? '' : 's'} selected`;
  }
  return null;
}

function providerLabel(provider: string): string {
  if (provider === 'github_prs') return 'GH';
  if (provider === 'confluence') return 'CF';
  if (provider === 'jira') return 'JR';
  return provider.slice(0, 2).toUpperCase();
}

function providerClass(provider: string): string {
  return SUPPORTED_PROVIDERS.includes(provider as SupportedProvider)
    ? provider.replace('_', '-')
    : 'other';
}
