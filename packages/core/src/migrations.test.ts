import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const migrationsDir = fileURLToPath(new URL('../migrations/', import.meta.url));
const baselinePath = fileURLToPath(new URL('../migrations/001_init.sql', import.meta.url));

function migrationFileNames(): string[] {
  return fs.readdirSync(migrationsDir)
    .filter(name => name.endsWith('.sql'))
    .sort();
}

describe('Product Reset MVP migrations', () => {
  it('keeps one clean project-scoped baseline', () => {
    const baseline = fs.readFileSync(baselinePath, 'utf8');

    for (const expectedTable of [
      'organizations',
      'projects',
      'project_integrations',
      'api_keys',
      'jira_work_items',
      'collaborative_edit_sessions',
      'execution_sessions',
      'conversation_turns',
      'agent_jobs',
      'runner_registrations',
      'runner_pairings',
      'project_repositories',
      'outbox_jobs',
    ]) {
      expect(baseline).toMatch(new RegExp(`create table ${expectedTable}\\b`, 'i'));
    }

    expect(migrationFileNames()).toEqual(['001_init.sql']);
    for (const removedTable of [
      'project_workflow',
      'tasks',
      'events',
      'runs',
      'context_docs',
      'comments',
      'processed_webhooks',
      'agent_profiles',
      'memory_embeddings',
    ]) {
      expect(baseline).not.toMatch(new RegExp(`create table ${removedTable}\\b`, 'i'));
    }

    expect(baseline).not.toMatch(/\bboards\b/i);
    expect(baseline).not.toMatch(/\bboard_id\b/i);
    expect(baseline).not.toMatch(/\bvector\b/i);
  });

  it('does not carry transition or legacy migration files', () => {
    expect(migrationFileNames()).toEqual(['001_init.sql']);
  });
});
