import { useState } from 'react';
import type { RunnerPairingCreated } from '@agentboard/contracts';
import { Field, TextInput } from '../../components/Field.js';
import { Panel } from '../../components/Panel.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import type { WebApiClient } from '../../api/client.js';
import { toUserFacingError } from '../../api/client.js';
import { buildRunnerPairingOnboarding } from '../../view-models/runnerPairing.js';
import { runnerStatusViewModel } from '../../view-models/status.js';
import { formatDate } from './formatters.js';
import type { SetupPanelFeedback, SetupRepositories, SetupRunners } from './types.js';

interface RunnerPanelProps extends SetupPanelFeedback {
  client: WebApiClient;
  projectId: string;
  runners: SetupRunners;
  repositories: SetupRepositories;
}

export function RunnerPanel({ client, projectId, runners, repositories, onDone, onError }: RunnerPanelProps) {
  const [name, setName] = useState('Customer runner');
  const [submitting, setSubmitting] = useState(false);
  const [pairing, setPairing] = useState<{ created: RunnerPairingCreated; runnerName: string } | null>(null);

  async function createPairing(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setPairing(null);
    try {
      const result = await client.createRunnerPairing(projectId, {
        name: name.trim() || 'Customer runner',
      });
      setPairing({ created: result, runnerName: name.trim() || 'Customer runner' });
      onDone('Pairing created. Give the one-time code to the customer runner now.');
    } catch (reason: unknown) {
      onError(toUserFacingError(reason));
    } finally {
      setSubmitting(false);
    }
  }

  async function copyCode() {
    if (!pairing) return;
    try {
      await navigator.clipboard.writeText(pairing.created.pairingCode);
      onDone('Pairing code copied. It will not be shown again after leaving this screen.');
    } catch {
      onError({ message: 'Clipboard access was not available. Copy the code manually.' });
    }
  }

  return (
    <Panel title="Customer runners" eyebrow="Client-owned execution">
      <p className="panel-intro">
        Agents run on the customer side. Create a one-time pairing code, then the runner exchanges it for its scoped token.
      </p>
      <RunnerList runners={runners} />
      <form className="inline-form" onSubmit={createPairing}>
        <Field label="Runner name">
          <TextInput
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={255}
          />
        </Field>
        <button className="button button--primary" type="submit" disabled={submitting}>
          {submitting ? 'Creating…' : 'Create pairing code'}
        </button>
      </form>
      {pairing ? (
        <PairingResult
          pairing={pairing.created}
          runnerName={pairing.runnerName}
          projectId={projectId}
          mappingKeys={repositories.filter(repository => repository.enabled).map(repository => repository.mappingKey)}
          onCopy={copyCode}
        />
      ) : null}
    </Panel>
  );
}

function RunnerList({ runners }: { runners: SetupRunners }) {
  return (
    <div className="resource-list">
      {runners.length ? (
        runners.map((runner) => (
          <div className="resource-row" key={runner.id}>
            <span className="resource-row__icon">⌁</span>
            <span className="resource-row__main">
              <strong>{runner.name}</strong>
              <span>{runner.runnerVersion} · {runner.capabilities.map((capability) => capability.kind).join(', ')}</span>
            </span>
            <StatusBadge status={runnerStatusViewModel(runner.status)} />
          </div>
        ))
      ) : (
        <span className="muted">No runners paired yet.</span>
      )}
    </div>
  );
}

function PairingResult({
  pairing,
  runnerName,
  projectId,
  mappingKeys,
  onCopy,
}: {
  pairing: RunnerPairingCreated;
  runnerName: string;
  projectId: string;
  mappingKeys: readonly string[];
  onCopy: () => Promise<void>;
}) {
  const onboarding = buildRunnerPairingOnboarding({
    agentBoardOrigin: window.location.origin,
    projectId,
    runnerName,
    mappingKeys,
  });

  return (
    <div className="runner-onboarding" role="status">
      <div className="pairing-code">
        <div>
          <span className="eyebrow">One-time code · expires {formatDate(pairing.expiresAt)}</span>
          <code>{pairing.pairingCode}</code>
        </div>
        <button className="button button--secondary" type="button" onClick={() => void onCopy()}>
          Copy code
        </button>
      </div>
      <div className="runner-onboarding__intro">
        <strong>Finish setup on the customer host</strong>
        <p>
          The code is consumed once by the pairing command. Its exchange prints the runner id and token on that host;
          keep that result there and never paste it into AgentBoard or commit it.
        </p>
      </div>
      <section className="runner-onboarding__step">
        <span className="eyebrow">1 · Pair the runner</span>
        <p>Save as <code>runner-product-reset-pairing.yaml</code>, replace the code placeholder, then run:</p>
        <pre className="json-preview">{onboarding.pairingConfig}</pre>
        <pre className="json-preview">{onboarding.pairingCommand}</pre>
      </section>
      <section className="runner-onboarding__step">
        <span className="eyebrow">2 · Configure local execution</span>
        <p>
          Use the <code>runnerId</code> and <code>runnerToken</code> from the exchange output. Add one private local
          path for each enabled mapping key; the server never receives these paths or your local model credentials.
        </p>
        <pre className="json-preview">{onboarding.runtimeConfig}</pre>
        <pre className="json-preview">{onboarding.runtimeCommand}</pre>
      </section>
    </div>
  );
}
