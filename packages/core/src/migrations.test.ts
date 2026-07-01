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

describe('project-native migrations', () => {
  it('keeps the baseline schema project-native instead of board-first', () => {
    const baseline = fs.readFileSync(baselinePath, 'utf8');

    for (const expectedTable of [
      'organizations',
      'projects',
      'project_workflow',
      'project_integrations',
      'tasks',
      'events',
      'runs',
    ]) {
      expect(baseline).toMatch(new RegExp(`create table ${expectedTable}\\b`, 'i'));
    }

    expect(baseline).not.toMatch(/\bboards\b/i);
    expect(baseline).not.toMatch(/\bboard_id\b/i);
  });

  it('does not carry board-to-project transition migrations', () => {
    const transitionalMigrations = migrationFileNames().filter(name =>
      /board.*project|project.*board/i.test(name)
    );

    expect(transitionalMigrations).toEqual([]);
  });
});
