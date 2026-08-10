import { useState } from 'react';
import { ErrorState, InlineNotice, LoadingState } from '../components/Feedback.js';
import type { UserFacingError, WebApiClient } from '../api/client.js';
import { useSetupData } from '../hooks/useSetupData.js';
import { IntegrationPanel } from './setup/IntegrationPanel.js';
import { RepositoryPanel } from './setup/RepositoryPanel.js';
import { RunnerPanel } from './setup/RunnerPanel.js';

interface SetupMessage {
  tone: 'success' | 'error';
  text: string;
}

export function SetupScreen({ client, projectId }: { client: WebApiClient; projectId: string }) {
  const setup = useSetupData(client, projectId);
  const [message, setMessage] = useState<SetupMessage | null>(null);

  if (setup.loading) return <LoadingState label="Loading project setup…" />;
  if (setup.error || !setup.data) {
    return <ErrorState message={setup.error?.message ?? 'Project setup is unavailable.'} onRetry={setup.reload} />;
  }

  function refresh() {
    setMessage(null);
    setup.reload();
  }

  function handleDone(text: string) {
    setMessage({ tone: 'success', text });
    setup.reload();
  }

  function handleError(error: UserFacingError) {
    setMessage({ tone: 'error', text: error.message });
  }

  return (
    <div className="content-column content-column--wide setup-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">Project administration</div>
          <h1>Setup</h1>
          <p>Connect the provider accounts and customer-owned runner that power collaborative edits.</p>
        </div>
        <button className="button button--secondary" type="button" onClick={refresh}>Refresh</button>
      </div>
      {message ? <InlineNotice tone={message.tone}>{message.text}</InlineNotice> : null}
      <div className="setup-grid">
        <RunnerPanel
          client={client}
          projectId={projectId}
          runners={setup.data.runners}
          repositories={setup.data.repositories}
          onDone={handleDone}
          onError={handleError}
        />
        <RepositoryPanel
          client={client}
          projectId={projectId}
          repositories={setup.data.repositories}
          onDone={handleDone}
          onError={handleError}
        />
      </div>
      <IntegrationPanel
        client={client}
        projectId={projectId}
        integrations={setup.data.integrations}
        onDone={handleDone}
        onError={handleError}
      />
    </div>
  );
}
