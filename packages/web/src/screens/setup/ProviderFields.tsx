import { Field, TextInput, TextArea } from '../../components/Field.js';
import type {
  ConfluenceSetupValues,
  GitHubSetupValues,
  JiraSetupValues,
} from '../../view-models/providerSetup.js';

interface JiraFieldsProps {
  values: JiraSetupValues;
  onChange(key: keyof JiraSetupValues, value: string): void;
  disabled: boolean;
}

export function JiraFields({ values, onChange, disabled }: JiraFieldsProps) {
  return <>
    <Field label="Connection name" hint="Optional; used to identify this connection">
      <TextInput
        value={values.name}
        onChange={(event) => onChange('name', event.target.value)}
        placeholder="Production Jira"
        disabled={disabled}
      />
    </Field>
    <Field label="Jira site URL" hint="Atlassian Cloud URL, for example https://acme.atlassian.net" required>
      <TextInput
        type="url"
        value={values.baseUrl}
        onChange={(event) => onChange('baseUrl', event.target.value)}
        placeholder="https://acme.atlassian.net"
        autoComplete="url"
        required
        disabled={disabled}
      />
    </Field>
    <Field label="Jira account email" required>
      <TextInput
        type="email"
        value={values.email}
        onChange={(event) => onChange('email', event.target.value)}
        placeholder="you@example.com"
        autoComplete="username"
        required
        disabled={disabled}
      />
    </Field>
    <Field label="Jira API token" hint="Create this in your Atlassian account security settings" required>
      <TextInput
        type="password"
        value={values.apiToken}
        onChange={(event) => onChange('apiToken', event.target.value)}
        autoComplete="new-password"
        required
        disabled={disabled}
      />
    </Field>
    <Field label="Jira project key" hint="The project whose issues AgentBoard syncs" required>
      <TextInput
        value={values.projectKey}
        onChange={(event) => onChange('projectKey', event.target.value)}
        placeholder="APP"
        required
        disabled={disabled}
      />
    </Field>
  </>;
}

interface ConfluenceFieldsProps {
  values: ConfluenceSetupValues;
  onChange(key: keyof ConfluenceSetupValues, value: string): void;
  disabled: boolean;
}

export function ConfluenceFields({ values, onChange, disabled }: ConfluenceFieldsProps) {
  return <>
    <Field label="Connection name" hint="Optional; used to identify this connection">
      <TextInput
        value={values.name}
        onChange={(event) => onChange('name', event.target.value)}
        placeholder="Product documentation"
        disabled={disabled}
      />
    </Field>
    <Field label="Confluence site URL" hint="Atlassian Cloud URL, for example https://acme.atlassian.net" required>
      <TextInput
        type="url"
        value={values.baseUrl}
        onChange={(event) => onChange('baseUrl', event.target.value)}
        placeholder="https://acme.atlassian.net"
        autoComplete="url"
        required
        disabled={disabled}
      />
    </Field>
    <Field label="Confluence account email" required>
      <TextInput
        type="email"
        value={values.email}
        onChange={(event) => onChange('email', event.target.value)}
        placeholder="you@example.com"
        autoComplete="username"
        required
        disabled={disabled}
      />
    </Field>
    <Field label="Confluence API token" hint="Create this in your Atlassian account security settings" required>
      <TextInput
        type="password"
        value={values.apiToken}
        onChange={(event) => onChange('apiToken', event.target.value)}
        autoComplete="new-password"
        required
        disabled={disabled}
      />
    </Field>
    <Field label="Pages to read for context" hint="One numeric page ID or Atlassian page URL per line" required className="field--full">
      <TextArea
        value={values.pageSelections}
        onChange={(event) => onChange('pageSelections', event.target.value)}
        placeholder={'https://acme.atlassian.net/wiki/spaces/ENG/pages/123456/Runbook\n123457'}
        rows={4}
        spellCheck={false}
        required
        disabled={disabled}
      />
    </Field>
  </>;
}

interface GitHubFieldsProps {
  values: GitHubSetupValues;
  onChange(key: keyof GitHubSetupValues, value: string): void;
  disabled: boolean;
}

export function GitHubFields({ values, onChange, disabled }: GitHubFieldsProps) {
  return <>
    <Field label="Connection name" hint="Optional; used to identify this connection">
      <TextInput
        value={values.name}
        onChange={(event) => onChange('name', event.target.value)}
        placeholder="GitHub pull requests"
        disabled={disabled}
      />
    </Field>
    <Field label="GitHub token" hint="A token with the permissions needed by your workflows; repositories are registered separately" required>
      <TextInput
        type="password"
        value={values.token}
        onChange={(event) => onChange('token', event.target.value)}
        autoComplete="new-password"
        required
        disabled={disabled}
      />
    </Field>
    <Field label="GitHub API base URL" hint="Optional; supported values are https://api.github.com or https://github.com">
      <TextInput
        type="url"
        value={values.apiBaseUrl}
        onChange={(event) => onChange('apiBaseUrl', event.target.value)}
        placeholder="https://api.github.com"
        autoComplete="url"
        disabled={disabled}
      />
    </Field>
  </>;
}
