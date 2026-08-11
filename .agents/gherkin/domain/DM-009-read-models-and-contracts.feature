# Card: DM-009 — read-models-and-contracts
# Status: @implemented
# Evidence:
# - packages/contracts/src/product-reset/collaborative-edit.ts:33-68,75-120
# - packages/contracts/src/product-reset/execution.ts:26-100
# - packages/contracts/src/product-reset/jira.ts:61-122
# - packages/contracts/src/product-reset/repositories.ts:19-158
# - packages/contracts/src/wire/projectAdmin.ts:6-61
# - packages/contracts/src/wire/apiError.ts:1-8
# - packages/core/src/product-reset/application/productResetService.ts:272-356,540-553
# - packages/core/src/product-reset/infra/pg/productResetPersistence.ts:216-258
# - packages/adapter-jira/src/productReset.ts:62-108,258-343,358-469
# - packages/adapter-confluence/src/productReset.ts:33-61,142-196
# - packages/adapter-github-prs/src/productReset.ts:18-42,80-155
# - packages/server/src/http/productResetServiceImpl.ts:87-116,118-143,151-168
# - packages/server/src/http/presenters/projectIntegrations.ts:7-23
# - packages/server/src/http/errors.ts:8-16
# - packages/server/src/http/routes/productReset.ts:108-125
# - packages/contracts/src/product-reset/product-reset.test.ts:129-326

@implemented @mvp
Feature: DM-009 Project Reset read models and transport contracts
  Background:
    Given public body and DTO contracts are strict Zod schemas at the HTTP boundary
    And selected list-query parsers are separate manual safeParse boundaries with equivalent strict key checks
    And Jira remains the system of record while AgentBoard stores only collaboration state and pending publication metadata

  Rule: Public CollaborativeEdit reads are project-scoped and distinguish stored from read-through data
    Scenario: A public session read returns the stored control-plane view
      Given a session belongs to the requested project
      When an authorized client lists or gets the session
      Then the response contains canonical Jira identity, persisted revision/hash, status, workspace URL, active job id, and open question id
      And active job id is present only for queued or running jobs

    Scenario: Workspace detail reads current Jira and structured collaboration state
      Given an authorized client requests the session workspace
      When the service assembles detail
      Then it reads the current Jira snapshot through the provider boundary
      And returns current issue, conversation, proposal, failure, and metadata-only evidence
      And conversation and proposal evidence are bounded by the documented limits

    Scenario: A cross-project read cannot resolve a session
      Given a session id exists in project A
      When a read is performed with project B
      Then persistence returns no session/work item for that scope
      And the transport returns the project-scoped not-found/forbidden result

  Rule: Jira and repository contracts protect provider and customer boundaries
    Scenario: A Jira locator is resolved into a canonical identity
      Given a human locator without provider issue id
      When the Jira adapter returns a snapshot
      Then the persisted identity includes provider, site URL, project key, issue key, and issue id
      And the revision contains both provider revision and snapshot hash

    Scenario: A patch cannot become an unapproved artifact copy
      Given a Jira patch proposal
      When it is validated
      Then only summary, ADF/null description, labels, and custom fields keyed by `customfield_<digits>` are allowed
      And each custom-field value may be any JSON value accepted by the contract
      And an empty patch or unsupported field is rejected

    Scenario: Structured evidence, durable jobs, and DTO fields protect local context
      Given a runner claim includes repository identities and selected Confluence bodies
      When structured evidence, durable job payloads, or public DTO fields are validated or serialized
      Then persisted repository evidence contains relative metadata only
      And local checkout paths, local source bodies, and model credentials are not accepted in those structured fields
      And read-through Confluence bodies remain ephemeral claim context rather than persisted data
      And free-form question text, proposal rationale, and error strings are not proven sanitized by these schemas

  Rule: Public project and error DTOs are canonical and secret-safe
    @implemented
    Scenario: Provider and parser failures do not share one HTTP status rule
      Given a Product Reset route parser rejects a request, a generic core ValidationError escapes another route, or provider composition cannot read an integration
      When the server error boundaries map the failure
      Then the Product Reset parser returns 400
      And the generic ValidationError boundary can return 422
      And provider selection/read failures can be normalized to 409
      And the internal adapter classes remain more specific than the consumer-facing conflict

    Scenario: An integration read exposes configuration status without dedicated credential columns
      Given an integration has encrypted credentials
      When its public DTO is serialized
      Then it includes provider, config, enabled state, and `hasCredentials`
      And it does not include the dedicated plaintext credential columns

    @gap
    Scenario: An integration config value is not proven secret-safe
      Given an integration config contains a provider secret-shaped value rather than the dedicated credentials object
      When its public DTO is serialized
      Then the config value is returned intact because config is an arbitrary record
      And only the dedicated encrypted credential columns are redacted
      And provider-specific config projection or secret-key sanitization is not implemented

    Scenario: Adapter and core errors use distinct internal taxonomies
      Given a Jira adapter returns a typed provider/revision error or core returns a Product Reset error
      When the outbox or HTTP boundary handles it
      Then provider retryability and revision conflicts remain adapter/outbox concerns for retry or dead-letter processing
      And adapter error classes are provider-specific rather than one uniform taxonomy
      And server composition may collapse provider selection/read failures to a generic Product Reset conflict

    Scenario: Known transport errors use the canonical envelope
      Given a route parser or Product Reset service raises a known error
      When the server maps it
      Then the response shape is `{ error: { code, message } }`
      And Product Reset route-parser errors are 400, Product Reset forbidden is 403, not-found is 404, and other Product Reset errors are 409

  Rule: Execution public reads intentionally omit result persistence
    @gap
    Scenario: An execution read returns state metadata but no delivery result model
      Given an Execution has completed or failed
      When its public read model is requested
      Then it exposes status, revision, and active job metadata
      And it does not return persisted deliveries, verification results, or a durable approval provenance link
      And the generic ValidationError boundary used by other HTTP routes maps to 422 `validation_failed`
      And `base_revision_conflict` and `jira_issue_mismatch` are normalized to the HTTP `jira_revision_conflict` code

  Rule: Contract refinements and optional fields preserve their explicit boundaries
    @implemented
    Scenario: Repository evidence line ranges reject non-positive or inverted coordinates
      Given repository evidence has optional lineStart and lineEnd coordinates
      When either coordinate is zero, negative, fractional, or lineEnd is below lineStart
      Then RepositoryEvidenceReferenceSchema rejects the evidence
      And a positive integer range with lineEnd greater than or equal to lineStart remains valid

    @implemented
    Scenario Outline: Optional and nullable read fields preserve their documented shape
      Given a canonical contract object omits or supplies the `<field>` field
      When the object is parsed at the public boundary
      Then `<field>` accepts the `<shape>` form and keeps omission distinct from explicit null where documented

      Examples:
        | field           | shape                         |
        | Jira issueId    | omitted or non-empty string   |
        | revision updatedAt | omitted or ISO datetime    |
        | execution baseBranch | omitted or non-empty string |
        | execution pullRequest | omitted or valid URL       |
        | session activeJobId | non-null or explicit null    |
        | session currentIssue | omitted read-through object |
        | session proposal | explicit null or proposal object |
        | session failure | explicit null or non-empty string |
        | runner lastSeenAt | explicit null or ISO datetime |

    @implemented
    Scenario Outline: Public collection limits remain bounded by contract
      Given a canonical read or result contains the `<collection>` collection
      When its length is at most `<limit>` or exceeds `<limit>`
      Then the contract accepts the bounded form and rejects the over-limit form

      Examples:
        | collection          | limit |
        | conversation        | 500   |
        | session evidence    | 500   |
        | proposal evidence   | 250   |
        | execution evidence  | 250   |
        | execution deliveries | 100  |
        | claim repositories  | 100   |
        | claim Confluence    | 100   |
