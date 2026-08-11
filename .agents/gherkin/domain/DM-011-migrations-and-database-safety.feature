# Card: DM-011 — migrations-and-database-safety
# Status: @implemented
# Evidence:
# - packages/core/src/migrate.ts:1-86
# - packages/core/src/integrationTestGuard.ts:1-30
# - packages/core/src/migrations.test.ts:1-58
# - packages/core/src/integrationTestGuard.test.ts:1-44
# - packages/core/migrations/001_init.sql:1-485
# - packages/core/src/db.ts:1-27

@implemented @mvp
Feature: DM-011 Migration execution and database safety invariants
  Background:
    Given core persistence uses the SQL files shipped beside the compiled migration module
    And schema_migrations is the migration ledger

  Rule: Migration discovery and application are location-independent and idempotent
    @implemented
    Scenario: Migration files are discovered beside the module and applied in filename order
      Given migrate is executed from an arbitrary current working directory with DATABASE_URL
      When it resolves the migration directory
      Then it derives the directory from import.meta.url rather than the process cwd
      And it sorts SQL filenames before applying them
      And it creates schema_migrations when absent

    @implemented
    Scenario: Each new migration is transactional and already-applied files are skipped
      Given a migration filename is absent from schema_migrations
      When migrate reads and applies that file
      Then it begins a transaction, executes the SQL, records the filename, and commits
      And a SQL failure rolls back both the file and its ledger row
      And a filename already recorded is not executed again

    @implemented
    Scenario: The migration entrypoint requires a database URL
      Given neither the function argument nor DATABASE_URL is configured
      When migrate or the direct migrate.js entrypoint runs
      Then it fails with DATABASE_URL is not set before opening the pool

  Rule: Integration tests are guarded against the normal development database
    @implemented
    Scenario: A missing or non-test database URL skips integration tests
      Given DATABASE_URL is absent or its database name does not contain test
      And AGENTBOARD_ALLOW_NON_TEST_DATABASE is not 1
      When shouldSkipIntegrationTests evaluates the environment
      Then it returns true

    @implemented
    Scenario: The explicit test override permits a named non-test database
      Given DATABASE_URL is present and AGENTBOARD_ALLOW_NON_TEST_DATABASE is 1
      When shouldSkipIntegrationTests evaluates the environment
      Then it returns false
      And a missing DATABASE_URL still returns true even with the override

  Rule: Relational constraints prevent cross-project or structurally invalid state
    @implemented
    Scenario: Project ownership and dependent rows are constrained by compound relations
      Given projects, integrations, Jira work items, sessions, jobs, runners, repositories, and outbox rows are persisted
      When a row references a project or a project-owned integration
      Then the foreign keys require the referenced project identity to match
      And deleting a project cascades its owned state where declared
      And runner API-key ownership and other explicitly restricted references can block deletion

    @implemented
    Scenario: Database checks enforce lifecycle and payload invariants
      Given a row is inserted into the canonical Product Reset tables
      When it violates a stage/status, non-negative version, one-subject job, lease, proposal/publication group, pairing hash/expiry, repository identity, or outbox result revision/hash check
      Then PostgreSQL rejects the row
      And the transaction does not expose a partially valid aggregate

    @implemented
    Scenario: Conversation and idempotency uniqueness serialize competing effects
      Given two writes target one session's open question, answer, start key, job key, or outbox key
      When PostgreSQL evaluates the partial or ordinary unique constraints
      Then it permits at most one open question/answer or idempotent aggregate effect
      And the losing transaction can be retried or reported as a conflict
