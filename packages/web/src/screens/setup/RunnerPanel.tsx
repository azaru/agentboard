import { useState } from 'react';
import type { RunnerPairingCreated } from '@agentboard/contracts';
import { Field, TextInput } from '../../components/Field.js';
import { Panel } from '../../components/Panel.js';
import { StatusBadge } from '../../components/StatusBadge.js';
import type { WebApiClient } from '../../api/client.js';
import { toUserFacingError } from '../../api/client.js';
import { runnerStatusViewModel } from '../../view-models/status.js';
import { formatDate } from './formatters.js';
import type { SetupPanelFeedback, SetupRunners } from './types.js';

interface RunnerPanelProps extends SetupPanelFeedback {
  client: WebApiClient;
  projectId: string;
  runners: SetupRunners;
}

export function RunnerPanel({ client, projectId, runners, onDone, onError }: RunnerPanelProps) {
  const [name, setName] = useState('Customer runner');
  const [submitting, setSubmitting] = useState(false);
  const [pairing, setPairing] = useState<RunnerPairingCreated | null>(null);

  async function createPairing(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setPairing(null);
    try {
      const result = await client.createRunnerPairing(projectId, {
        name: name.trim() || 'Customer runner',
      });
      setPairing(result);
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
      await navigator.clipboard.writeText(pairing.pairingCode);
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
      {pairing ? <PairingCode pairing={pairing} onCopy={copyCode} /> : null}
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

function PairingCode({ pairing, onCopy }: { pairing: RunnerPairingCreated; onCopy: () => Promise<void> }) {
  return (
    <div className="pairing-code" role="status">
      <div>
        <span className="eyebrow">Show once · expires {formatDate(pairing.expiresAt)}</span>
        <code>{pairing.pairingCode}</code>
      </div>
      <button className="button button--secondary" type="button" onClick={() => void onCopy()}>
        Copy code
      </button>
    </div>
  );
}
