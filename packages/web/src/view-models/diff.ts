import type {
  CollaborativeEditProposal,
  JiraIssueSnapshot,
} from '@agentboard/contracts';
import { formatJiraFields, formatJsonValue } from './jira.js';

export type JiraDiffField = 'summary' | 'description' | 'labels' | 'customFields';

export interface JiraDiffRow {
  field: JiraDiffField;
  label: string;
  before: string;
  after: string;
  changed: boolean;
}

const labels: Record<JiraDiffField, string> = {
  summary: 'Summary',
  description: 'Description',
  labels: 'Labels',
  customFields: 'Custom fields',
};

export function buildJiraDiff(
  currentIssue: JiraIssueSnapshot | undefined,
  proposal: CollaborativeEditProposal,
): JiraDiffRow[] {
  const before = formatJiraFields(currentIssue?.fields);
  const patch = proposal.patch;
  const rows = (Object.keys(labels) as JiraDiffField[])
    .filter((field) => Object.prototype.hasOwnProperty.call(patch, field))
    .map((field) => {
      const after = field === 'description'
        ? formatJiraFields({
          summary: before.summary,
          description: patch.description ?? null,
          labels: [],
          customFields: {},
        }).description
        : field === 'labels'
          ? patch.labels?.join(', ') || '—'
          : field === 'customFields'
            ? formatJsonValue(patch.customFields)
            : patch.summary ?? '—';
      return {
        field,
        label: labels[field],
        before: before[field],
        after,
        changed: before[field] !== after,
      };
    });
  return rows;
}
