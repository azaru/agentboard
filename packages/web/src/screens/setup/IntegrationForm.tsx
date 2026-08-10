import { useState, type Dispatch, type SetStateAction } from 'react';
import type { ProjectIntegrationCreateInput } from '@agentboard/contracts';
import { Field } from '../../components/Field.js';
import type { UserFacingError, WebApiClient } from '../../api/client.js';
import { toUserFacingError } from '../../api/client.js';
import {
  buildConfluenceIntegrationPayload,
  buildGitHubIntegrationPayload,
  buildJiraIntegrationPayload,
  SUPPORTED_PROVIDERS,
  type ConfluenceSetupValues,
  type GitHubSetupValues,
  type JiraSetupValues,
  type SupportedProvider,
} from '../../view-models/providerSetup.js';
import { ConfluenceFields, GitHubFields, JiraFields } from './ProviderFields.js';

interface IntegrationFormProps {
  client: WebApiClient;
  projectId: string;
  onDone(text: string): void;
  onError(error: UserFacingError): void;
}

interface ProviderFormState {
  jira: JiraSetupValues;
  confluence: ConfluenceSetupValues;
  github_prs: GitHubSetupValues;
}

const initialProviderForms: ProviderFormState = {
  jira: { name: '', baseUrl: '', email: '', apiToken: '', projectKey: '' },
  confluence: { name: '', baseUrl: '', email: '', apiToken: '', pageSelections: '' },
  github_prs: { name: '', token: '', apiBaseUrl: '' },
};

export function IntegrationForm({ client, projectId, onDone, onError }: IntegrationFormProps) {
  const [provider, setProvider] = useState<SupportedProvider>('jira');
  const [forms, setForms] = useState<ProviderFormState>(initialProviderForms);
  const [busy, setBusy] = useState(false);

  function updateJira(key: keyof JiraSetupValues, value: string): void {
    setForms((current) => ({ ...current, jira: { ...current.jira, [key]: value } }));
  }

  function updateConfluence(key: keyof ConfluenceSetupValues, value: string): void {
    setForms((current) => ({ ...current, confluence: { ...current.confluence, [key]: value } }));
  }

  function updateGitHub(key: keyof GitHubSetupValues, value: string): void {
    setForms((current) => ({ ...current, github_prs: { ...current.github_prs, [key]: value } }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const payload = buildProviderPayload(provider, forms);
      await client.createProjectIntegration(projectId, payload);
      onDone(`${providerDisplayName(provider)} connection created. Credentials are encrypted server-side and will not be shown again.`);
    } catch (reason: unknown) {
      onError(toUserFacingError(reason));
    } finally {
      clearProviderSecrets(provider, setForms);
      setBusy(false);
    }
  }

  return (
    <form className="form-grid integration-form" onSubmit={submit}>
      <div className="integration-form__notice">
        <strong>Credentials are used only to connect this project.</strong>
        <span>
          They are sent in the create request, encrypted at rest by the server, and cleared from this form after submission. They are never stored in the URL or browser storage and are never rendered back.
        </span>
      </div>
      <Field label="Provider" required>
        <select
          className="text-input"
          value={provider}
          onChange={(event) => setProvider(event.target.value as SupportedProvider)}
          disabled={busy}
        >
          {SUPPORTED_PROVIDERS.map((item) => (
            <option value={item} key={item}>{providerDisplayName(item)}</option>
          ))}
        </select>
      </Field>
      {provider === 'jira' ? <JiraFields values={forms.jira} onChange={updateJira} disabled={busy} /> : null}
      {provider === 'confluence' ? <ConfluenceFields values={forms.confluence} onChange={updateConfluence} disabled={busy} /> : null}
      {provider === 'github_prs' ? <GitHubFields values={forms.github_prs} onChange={updateGitHub} disabled={busy} /> : null}
      <div className="form-actions">
        <button className="button button--primary" type="submit" disabled={busy}>
          {busy ? 'Connecting…' : `Connect ${providerDisplayName(provider)}`}
        </button>
      </div>
    </form>
  );
}

function buildProviderPayload(provider: SupportedProvider, forms: ProviderFormState): ProjectIntegrationCreateInput {
  if (provider === 'jira') return buildJiraIntegrationPayload(forms.jira);
  if (provider === 'confluence') return buildConfluenceIntegrationPayload(forms.confluence);
  return buildGitHubIntegrationPayload(forms.github_prs);
}

function clearProviderSecrets(provider: SupportedProvider, setForms: Dispatch<SetStateAction<ProviderFormState>>): void {
  setForms((current) => {
    if (provider === 'jira') return { ...current, jira: { ...current.jira, apiToken: '' } };
    if (provider === 'confluence') return { ...current, confluence: { ...current.confluence, apiToken: '' } };
    return { ...current, github_prs: { ...current.github_prs, token: '' } };
  });
}

function providerDisplayName(provider: SupportedProvider): string {
  if (provider === 'github_prs') return 'GitHub';
  return provider[0].toUpperCase() + provider.slice(1);
}
