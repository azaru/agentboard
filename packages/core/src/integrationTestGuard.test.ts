import { describe, expect, it } from 'vitest';
import {
  ALLOW_NON_TEST_DATABASE_ENV,
  extractDatabaseName,
  isClearlyTestDatabase,
  shouldSkipIntegrationTests,
} from './integrationTestGuard.js';

describe('integration test guard', () => {
  it('extracts the database name from a postgres URL', () => {
    expect(extractDatabaseName('postgresql://agent:secret@localhost:5432/agentboard_test')).toBe('agentboard_test');
  });

  it('extracts the database name from a key-value postgres connection string', () => {
    expect(extractDatabaseName('host=localhost port=5432 dbname=agentboard_test user=agent')).toBe('agentboard_test');
  });

  it('accepts databases whose name clearly contains test', () => {
    expect(isClearlyTestDatabase('postgresql://agent:secret@localhost:5432/agentboard_test')).toBe(true);
    expect(isClearlyTestDatabase('postgresql://agent:secret@localhost:5432/mytestdb')).toBe(true);
  });

  it('rejects non-test databases by default', () => {
    expect(shouldSkipIntegrationTests({
      DATABASE_URL: 'postgresql://agent:secret@localhost:5432/agentboard_dev',
    })).toBe(true);
  });

  it('skips integration tests when DATABASE_URL is missing', () => {
    expect(shouldSkipIntegrationTests({})).toBe(true);
  });

  it('allows an explicit override for non-test databases', () => {
    expect(shouldSkipIntegrationTests({
      DATABASE_URL: 'postgresql://agent:secret@localhost:5432/agentboard_dev',
      [ALLOW_NON_TEST_DATABASE_ENV]: '1',
    })).toBe(false);
  });

  it('still skips when override is set but DATABASE_URL is missing', () => {
    expect(shouldSkipIntegrationTests({
      [ALLOW_NON_TEST_DATABASE_ENV]: '1',
    })).toBe(true);
  });
});
