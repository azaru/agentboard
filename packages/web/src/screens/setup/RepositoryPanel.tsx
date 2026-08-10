import { useState } from 'react';
import type { RepositoryLocator } from '@agentboard/contracts';
import { Field, TextInput } from '../../components/Field.js';
import { Panel } from '../../components/Panel.js';
import type { WebApiClient } from '../../api/client.js';
import { toUserFacingError } from '../../api/client.js';
import type { SetupPanelFeedback, SetupRepositories } from './types.js';

interface RepositoryPanelProps extends SetupPanelFeedback {
  client: WebApiClient;
  projectId: string;
  repositories: SetupRepositories;
}

interface RepositoryFormValues {
  owner: string;
  name: string;
  mappingKey: string;
}

const emptyForm: RepositoryFormValues = {
  owner: '',
  name: '',
  mappingKey: '',
};

export function RepositoryPanel({ client, projectId, repositories, onDone, onError }: RepositoryPanelProps) {
  const [form, setForm] = useState<RepositoryFormValues>(emptyForm);
  const [submitting, setSubmitting] = useState(false);

  function update(key: keyof RepositoryFormValues, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    try {
      const repository: RepositoryLocator = {
        provider: 'github',
        owner: form.owner.trim(),
        name: form.name.trim(),
      };
      await client.registerProjectRepository(projectId, {
        repository,
        mappingKey: form.mappingKey.trim(),
        enabled: true,
      });
      setForm(emptyForm);
      onDone('Repository verified and mapped. The local path stays private to the runner.');
    } catch (reason: unknown) {
      onError(toUserFacingError(reason));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Panel title="GitHub repositories" eyebrow="Metadata only">
      <p className="panel-intro">
        The server verifies the GitHub identity. The runner maps this key to a local clone; no local path or source body is sent here.
      </p>
      <RepositoryList repositories={repositories} />
      <details className="details-form">
        <summary>Register a verified repository</summary>
        <form className="form-grid" onSubmit={submit}>
          <Field label="Owner" required>
            <TextInput
              value={form.owner}
              onChange={(event) => update('owner', event.target.value)}
              placeholder="acme"
              required
            />
          </Field>
          <Field label="Name" required>
            <TextInput
              value={form.name}
              onChange={(event) => update('name', event.target.value)}
              placeholder="payments"
              required
            />
          </Field>
          <Field label="Runner mapping key" hint="The key used in the runner config" required>
            <TextInput
              value={form.mappingKey}
              onChange={(event) => update('mappingKey', event.target.value)}
              placeholder="payments"
              required
            />
          </Field>
          <div className="form-actions">
            <button className="button button--primary" type="submit" disabled={submitting}>
              {submitting ? 'Verifying…' : 'Verify and register'}
            </button>
          </div>
        </form>
      </details>
    </Panel>
  );
}

function RepositoryList({ repositories }: { repositories: SetupRepositories }) {
  return (
    <div className="resource-list">
      {repositories.length ? (
        repositories.map((mapping) => (
          <div className="resource-row" key={mapping.id}>
            <span className="resource-row__icon">⌘</span>
            <span className="resource-row__main">
              <strong>{mapping.repository.fullName}</strong>
              <span>Mapping key: <code>{mapping.mappingKey}</code></span>
            </span>
            <span className={`state-text state-text--${mapping.enabled ? 'success' : 'muted'}`}>
              {mapping.enabled ? 'Enabled' : 'Disabled'}
            </span>
          </div>
        ))
      ) : (
        <span className="muted">No repositories mapped yet.</span>
      )}
    </div>
  );
}
