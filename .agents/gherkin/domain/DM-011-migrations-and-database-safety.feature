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
    And the baseline contains thirteen Product Reset tables plus the schema_migrations table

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
      When it violates a stage/status, non-negative version, one-subject job, lease, proposal/publication group, pairing hash/expiry, repository full-name or mapping-key, or outbox result revision/hash check
      Then PostgreSQL rejects the row
      And the transaction does not expose a partially valid aggregate

    @implemented
    Scenario: Conversation and idempotency uniqueness serialize competing effects
      Given two writes target one session's open question, answer, start key, job key, or outbox key
      When PostgreSQL evaluates the partial or ordinary unique constraints
      Then it permits at most one open question/answer or idempotent aggregate effect
      And the losing transaction can be retried or reported as a conflict

    @implemented
    Scenario: The baseline table inventory is project-native and excludes retired stores
      Given the migration baseline is loaded
      When its CREATE TABLE statements are inspected
      Then it contains organizations, projects, project_integrations, api_keys, jira_work_items, collaborative_edit_sessions, execution_sessions, conversation_turns, agent_jobs, runner_registrations, runner_pairings, project_repositories, and outbox_jobs
      And schema_migrations is created by the migration runner rather than the baseline SQL file

    @implemented
    Scenario Outline: SQL defaults establish the initial Product Reset state
      Given a new `<table>` row omits `<column>`
      When PostgreSQL applies the baseline default
      Then `<column>` starts as `<value>`

      Examples:
        | table                       | column             | value                         |
        | project_integrations        | config             | empty JSON object             |
        | project_integrations        | enabled            | true                          |
        | api_keys                    | capabilities       | empty JSON array              |
        | jira_work_items             | provider           | jira                          |
        | collaborative_edit_sessions | status             | queued                        |
        | collaborative_edit_sessions | proposed_evidence  | empty JSON array              |
        | collaborative_edit_sessions | version            | 0                             |
        | execution_sessions          | stage              | implementation                |
        | execution_sessions          | status             | queued                        |
        | execution_sessions          | version            | 0                             |
        | agent_jobs                  | status             | queued                        |
        | agent_jobs                  | attempts           | 0                             |
        | agent_jobs                  | max_attempts       | 10                            |
        | runner_registrations        | runner_version     | unknown                       |
        | runner_registrations        | protocol_version   | product-reset/1              |
        | runner_registrations        | status             | active                        |
        | runner_registrations        | metadata           | empty JSON object             |
        | project_repositories        | provider           | github                        |
        | project_repositories        | enabled            | true                          |
        | project_repositories        | metadata           | empty JSON object             |
        | outbox_jobs                 | status             | pending                       |
        | outbox_jobs                 | attempts           | 0                             |
        | outbox_jobs                 | max_attempts       | 10                            |

  @gap
  Rule: Migration source tests do not execute the PostgreSQL failure path
    @gap
    Scenario: Migration transaction behavior is implemented but not exercised by migration unit tests
      Given `packages/core/src/migrate.ts` begins, commits, and rolls back each new migration file
      When `packages/core/src/migrations.test.ts` runs
      Then the unit test checks the single baseline filename and retired-table exclusions
      And it does not execute a PostgreSQL rollback or already-applied ledger replay
      And the runtime implementation remains the current source of truth for those behaviors
