# Card: DM-014 — contract-and-sql-boundaries
# Status: @implemented
# Evidence:
# - packages/contracts/src/product-reset/common.ts:1-31
# - packages/contracts/src/product-reset/repositories.ts:8-158
# - packages/contracts/src/product-reset/jira.ts:10-122
# - packages/contracts/src/product-reset/conversation.ts:1-44
# - packages/contracts/src/product-reset/collaborative-edit.ts:18-120
# - packages/contracts/src/product-reset/agent-jobs.ts:30-169
# - packages/contracts/src/product-reset/execution.ts:16-101
# - packages/contracts/src/product-reset/runner.ts:13-82
# - packages/contracts/src/wire/apiError.ts:1-8
# - packages/contracts/src/wire/projectAdmin.ts:1-61
# - packages/server/src/http/routes/productReset.ts:31-83
# - packages/runner/src/product-reset/config.ts:41-284
# - packages/core/src/product-reset/infra/pg/conversationTurns.ts:9-223
# - packages/core/src/product-reset/infra/pg/collaborativeEditSessions.ts:12-770
# - packages/core/src/product-reset/infra/pg/runnerRegistrations.ts:10-189
# - packages/core/src/product-reset/infra/pg/outboxJobs.ts:11-369
# - packages/core/migrations/001_init.sql:1-485
# - packages/core/src/migrate.ts:1-86
# - packages/contracts/src/product-reset/product-reset.test.ts:82-376
# - packages/contracts/src/wire/projectAdmin.test.ts:9-55
# - packages/contracts/src/wire/apiError.test.ts:4-23
# - packages/core/src/product-reset/infra/pg/productResetPersistence.test.ts:1-80

@implemented @mvp
Feature: DM-014 Contract and SQL boundary behavior
  Background:
    Given canonical HTTP and application paths parse public contracts before persistence
    And direct PostgreSQL helpers can reach SQL-valid states without every canonical application refinement
    And Jira remains the only approved artifact while these contracts describe metadata and control-plane state

  Rule: Contract vocabularies, unions, strict objects, and refinements are observable
    @implemented
    Scenario: Contract enums and discriminated unions reject undeclared literals
      Given a request, read model, job payload, result, capability, conversation turn, or approval outcome reaches a contract boundary
      When its enum discriminator contains a value outside the declared vocabulary or an unknown object field is supplied
      Then the contract rejects the value
      And the declared collaborative, execution, question, answer, lease, and approval branches remain distinct

    @implemented
    Scenario Outline: Contract limits reject values beyond the documented bounds
      Given a canonical object contains `<field>` at or below its contract boundary
      When the same field exceeds the documented boundary
      Then the bounded form is accepted and the over-bound form is rejected

      Examples:
        | field                         | boundary                         |
        | Jira project key              | 50 characters                    |
        | Jira issue key                | 100 characters                   |
        | repository mapping key        | 128 characters                   |
        | repository relative path      | 2048 characters                  |
        | question prompt/rationale     | 10000 characters                 |
        | human answer                  | 20000 characters                 |
        | proposal/error text           | 20000 characters                 |
        | conversation evidence         | 100 references                   |
        | proposal/delivery evidence   | 250 references                   |
        | claim conversation            | 500 turns                        |
        | claim repositories            | 100 identities                   |
        | Confluence read-through body  | 250000 characters                |
        | runner pairing expiry         | 60..86400 seconds                |
        | job lease duration            | 30..3600 seconds                 |

    @implemented
    Scenario: Repository identity, locator, and relative evidence rules are canonicalized before persistence
      Given a repository identity, locator, mapping, or evidence reference crosses the contract boundary
      When owner/name pairing, fullName equality, mapping-key syntax, relative-path safety, or repository provider is invalid
      Then the contract rejects the value
      And a valid identity contains no local checkout path or source body

    @implemented
    Scenario: Repository evidence line ranges reject non-positive or inverted coordinates
      Given repository evidence optionally contains lineStart and lineEnd
      When either coordinate is zero, negative, fractional, or lineEnd is below lineStart
      Then RepositoryEvidenceReferenceSchema rejects the reference
      And positive integer coordinates with lineEnd greater than or equal to lineStart remain valid

    @gap
    Scenario: Jira patch and custom-field refinements distinguish empty patches from arbitrary JSON values
      Given a Jira patch contains only fields allowed by the patch object
      When the patch is empty, contains `customFields: {}`, or contains a custom-field key outside `customfield_<digits>`
      Then an empty top-level patch and an invalid custom-field key are rejected
      But `customFields: {}` passes the current top-level refinement and can reach the adapter no-op PUT path
      And values under a valid custom-field key may be any JSON value accepted by JsonValueSchema

    @gap
    Scenario: Generic URL schemas validate URL syntax without one provider-safe protocol policy
      Given a Jira, repository, Confluence, workspace, or pull-request URL field uses `z.string().url()`
      When the value has URL syntax accepted by Zod but carries an unsafe protocol or provider-specific credentials/query/fragment
      Then the contract can accept the syntactically valid URL
      And adapter or composition boundaries remain responsible for their narrower URL policy

    @implemented
    Scenario Outline: Optional and nullable fields preserve omission versus explicit null
      Given a contract object contains the `<field>` field
      When the field is omitted, supplied in its optional shape, or supplied as explicit null where allowed
      Then the parser preserves the documented optional/null distinction

      Examples:
        | field                 | optional shape                    |
        | Jira issueId          | omitted or non-empty string       |
        | revision updatedAt   | omitted or ISO datetime           |
        | execution baseBranch | omitted or non-empty string       |
        | pullRequest          | omitted or valid URL              |
        | activeJobId          | non-null or explicit null         |
        | currentIssue         | omitted read-through snapshot     |
        | proposal             | explicit null or proposal         |
        | failure              | explicit null or non-empty string |
        | runner lastSeenAt    | explicit null or ISO datetime     |

  Rule: Internal persistence schemas are stricter than raw JSON columns
    @implemented
    Scenario: Persistence Zod schemas bound question, answer, evidence, capability, and provider payload columns
      Given a row is read or written through the canonical PG helpers
      When its question payload, answer payload, evidence array, runner capability array, Jira workspace-link payload, or Jira update payload is parsed
      Then the helper applies the corresponding strict Zod schema and bounded collection
      And an invalid canonical row raises a persistence parsing error rather than becoming a valid DTO

    @gap
    Scenario: Raw SQL can bypass nested persistence schemas while retaining JSON object checks
      Given a direct SQL caller writes an object into a Product Reset JSONB column
      When the nested object does not satisfy the internal payload schema
      Then SQL may accept the object if its table-level object/type checks pass
      And the canonical PG mapper or application path is the current stricter boundary

  Rule: The migration baseline exposes thirteen project-native tables and a separate ledger
    @implemented
    Scenario: The baseline contains thirteen Product Reset tables plus the migration ledger
      Given the migration runner creates schema_migrations before reading SQL files
      When the baseline file is applied
      Then it creates organizations, projects, project_integrations, api_keys, jira_work_items, collaborative_edit_sessions, execution_sessions, conversation_turns, agent_jobs, runner_registrations, runner_pairings, project_repositories, and outbox_jobs
      And schema_migrations stores one filename and applied timestamp per applied migration

    @implemented
    Scenario Outline: SQL defaults establish initial Product Reset state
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

    @implemented
    Scenario: Compound project foreign keys preserve ownership and declared cascades
      Given a dependent Jira item, session, job, runner, repository, conversation, or outbox row references a project-owned parent
      When PostgreSQL validates the compound relation or the parent project is deleted
      Then the referenced project identity must match where a compound FK is declared
      And declared project-owned cascades delete dependent state while restricted references can block deletion

    @implemented
    Scenario: Unique and partial indexes serialize identity and concurrency effects
      Given concurrent writes target project identities, session start keys, job/outbox idempotency keys, runner keys, pairing hashes, repository mappings, open questions, or answers
      When PostgreSQL evaluates the unique constraints and partial indexes
      Then at most one row wins for each declared identity or open-effect predicate
      And the losing write is surfaced for retry or conflict handling

    @implemented
    Scenario: SQL checks cover declared lifecycle, payload, lease, and identity predicates
      Given a raw row violates a declared stage/status enum, non-negative version, one-subject job, lease tuple, proposal/publication group, pairing hash/expiry, repository full-name/mapping-key, or Jira result revision/hash predicate
      When PostgreSQL evaluates the baseline checks
      Then the row is rejected before commit
      And checks not present in the baseline remain application or future-hardening responsibilities

  Rule: Raw SQL seams remain observably broader than canonical application policy
    @gap
    Scenario: Conversation foreign keys require id and session but not question type or open state
      Given `question_id` or `active_question_id` points to a same-session conversation row
      When that row is an answer or an already answered question
      Then the current compound FK can accept the identifier
      And the canonical conversation application path performs the stronger semantic check

    @gap
    Scenario: Raw outbox payloads are object-only at the SQL boundary
      Given a direct SQL caller inserts a `jira_issue_update` or `jira_workspace_link` row
      When its payload is an object with missing or malformed nested provider fields
      Then the table-level JSON object check may pass or only check selected presence keys
      And the canonical outbox Zod payload schema is not automatically applied by PostgreSQL

    @gap
    Scenario: SQL permits attempts above max_attempts and some enum-valid status combinations
      Given an agent_jobs or outbox_jobs row has attempts greater than max_attempts or a product-invalid but enum-valid status/proposal combination
      When a raw caller writes the row
      Then non-negative/positive and enum checks can still pass
      And the worker query or canonical application transition remains the current guard

    @gap
    Scenario: SQL runner and repository predicates are weaker than their canonical contracts
      Given a raw runner registration or repository mapping is inserted
      When capabilities exceed the Zod cardinality/item shape or owner/name/external text violates contract bounds not present in SQL
      Then the table-level array/provider/full-name/mapping-key checks may still pass
      And the canonical Zod/core path remains stricter than direct SQL
