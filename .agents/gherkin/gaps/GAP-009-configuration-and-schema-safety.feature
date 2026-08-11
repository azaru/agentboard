# Card: GAP-009 — configuration-and-schema-safety
# Status: @gap
# Evidence:
# - packages/contracts/src/wire/projectAdmin.ts:16-47
# - packages/core/src/projects.ts:231-245,274-280,326-347
# - packages/server/src/http/presenters/projectIntegrations.ts:7-19
# - packages/core/migrations/001_init.sql:50-62,208-249,254-314,385-409,416-475
# - packages/core/src/product-reset/infra/pg/conversationTurns.ts:91-223
# - packages/core/src/product-reset/infra/pg/outboxJobs.ts:11-194
# - packages/core/src/product-reset/infra/pg/runnerRegistrations.ts:10-189
# - packages/contracts/src/product-reset/runner.ts:13-82
# - packages/runner/src/product-reset/config.ts:113-242
# - packages/adapter-kit/src/index.ts:15-20
# - packages/server/src/http/presenters/projectIntegrations.test.ts:1-32
# - packages/contracts/src/wire/projectAdmin.test.ts:9-55

@gap @future @phase_2
Feature: GAP-009 Configuration and schema safety parity
  Background:
    Given canonical contracts and application services coexist with direct SQL and provider composition seams
    And current behavior is recorded separately from the future safety target

  Rule: Public integration configuration must not become an unredacted secret channel
    @gap
    Scenario: An arbitrary integration config value is returned intact
      Given an integration stores a secret-shaped value inside its arbitrary config record
      When the project integration presenter serializes the public DTO
      Then the config value is returned intact
      And dedicated encrypted credential columns are represented only by hasCredentials
      And the current DTO does not provide provider-specific config redaction

    @future
    Scenario: Provider-specific integration config is projected without secret-bearing values
      Given provider configuration contains public settings and secret-shaped values
      When a project integration is serialized for a public client
      Then only the provider-approved public configuration is returned
      And secret-bearing values are omitted or replaced by safe metadata

  Rule: Conversation references must preserve question type and open-question state
    @gap
    Scenario: A same-session answer row can satisfy the current conversation foreign key
      Given conversation_turns.question_id or collaborative_edit_sessions.active_question_id references a same-session turn
      When the referenced turn is an answer or an already answered question
      Then the current compound FK checks only identifier and session equality
      And the raw database seam does not enforce question type or open status

    @future
    Scenario: Conversation reference constraints reject non-question or closed targets
      Given a question_id or active_question_id points to a same-session turn
      When the target is not an open question
      Then persistence rejects the write before commit
      And canonical and raw persistence paths expose the same invariant

  Rule: API-key project scope must be bound to organization scope
    @gap
    Scenario: Independent API-key organization and project FKs permit a mismatched pair
      Given an API-key row supplies organization_id and project_id that each reference an existing row
      When PostgreSQL validates the row
      Then each independent FK can pass
      But no compound organization/project relation proves ownership

    @future
    Scenario: API-key scope rejects a project outside its organization
      Given a token declares organization O and project P
      When P belongs to another organization
      Then core and persistence reject the token scope before project data is read or mutated

  Rule: Raw outbox inserts must match the canonical provider payload and subject contracts
    @gap
    Scenario: A raw Jira outbox object can bypass nested identity and patch validation
      Given a direct SQL caller inserts a `jira_issue_update` payload that is an object
      When the nested Jira identity, patch, or collaborative subject is incomplete
      Then current table checks do not apply the full JiraIssueIdentitySchema or JiraIssuePatchSchema
      And the canonical outbox helper remains the stricter current boundary

    @future
    Scenario: Every outbox persistence entry point validates nested provider payloads
      Given a Jira workspace-link or issue-update effect is inserted through any persistence entry point
      When its nested identity, patch, integration, session, or execution subject is inconsistent
      Then the write fails with one stable invariant error before it becomes claimable

  Rule: Database lifecycle checks need parity with worker and application policy
    @gap
    Scenario: SQL permits attempts above max_attempts and some enum-valid status combinations
      Given an agent_jobs or outbox_jobs row has attempts greater than max_attempts or an enum-valid but product-invalid status/proposal combination
      When a raw caller writes the row
      Then the non-negative/positive and enum checks can pass
      And the worker query or canonical transition graph remains the current guard

    @future
    Scenario: Persistence rejects retry counters and status combinations outside product policy
      Given a job or session write violates attempts/max_attempts or status/proposal/publication relationships
      When the write reaches any persistence entry point
      Then it fails before commit with the canonical invariant error

    @gap
    Scenario: SQL runner and repository checks are weaker than Zod contract bounds
      Given a raw runner registration or repository mapping contains an over-cardinality capability array or contract-invalid owner/name/external text
      When SQL evaluates only its array/provider/full-name/mapping-key checks
      Then the row can pass checks that the canonical Zod/core path would reject

    @future
    Scenario: SQL and Zod enforce the same runner and repository limits
      Given runner capabilities and repository identity cross either the contract or SQL boundary
      When cardinality, item shape, length, provider, or identity consistency is invalid
      Then both boundaries reject the same invalid state

  Rule: Provider URL safety must be narrower than generic URL syntax
    @gap
    Scenario: Generic URL parsing accepts syntax that provider boundaries may reject
      Given a Jira, Confluence, workspace, repository, or pull-request URL uses a syntactically valid non-HTTP scheme or carries credentials/query/fragment
      When the generic contract `.url()` parser runs
      Then it may accept the value
      And adapter or composition policy remains responsible for the narrower provider-safe URL rule

    @future
    Scenario: Public provider URLs require safe protocol and authority policy
      Given a provider URL is supplied to a public contract or outbox payload
      When its scheme, authority, credentials, query, fragment, or configured origin is unsafe
      Then validation rejects it before provider HTTP or UI navigation

  Rule: Runner configuration numeric and argument semantics need contract parity
    @gap
    Scenario: Runner positive-number and token parsing is more permissive than contract limits
      Given runner YAML supplies fractional positive timing, an unbounded token, or argument strings with whitespace
      When `parseProductResetRunnerConfig` parses the file
      Then fractional timings are accepted, token length is not capped by RunnerTokenSchema, and args are not trimmed
      And only the documented integer/bounded helpers reject their invalid values

    @future
    Scenario: Runner configuration applies strict numeric, token, and argument normalization
      Given runner YAML contains fractional/unbounded timing, an overlong token, or unsafe argument whitespace
      When the future configuration validator parses the file
      Then it rejects or normalizes the value consistently with the public runner contracts
