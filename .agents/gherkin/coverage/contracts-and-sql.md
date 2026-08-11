# Contracts and SQL coverage matrix

This matrix is a schema/SQL-first traceability index for the public contracts,
runner configuration parser, internal persistence schemas, and
`packages/core/migrations/001_init.sql`. It is based on the current source
state and does not claim automatic generation.

Every observable boundary is mapped to a literal Feature/Scenario. Current
weaknesses are represented by an `@gap` observed scenario and their desired
hardening by an `@future` scenario in `GAP-009`; they are not reported as
implemented capabilities. Pure type aliases, inferred types, imports, and
non-unique performance indexes are excluded only where they have no independent
input/output/state behavior.

## Inventory denominators

| Surface | Count | Evidence |
| --- | ---: | --- |
| Contract source modules, excluding tests | 10 | `packages/contracts/src/product-reset/` and `packages/contracts/src/wire/` |
| Contract schema declarations, exported + private | 102 | The ten modules below; aliases are counted as declarations because they are public schema names. |
| Exported contract schemas | 89 | `packages/contracts/src/index.ts:1-25` |
| Contract refinements | 6 | `packages/contracts/src/product-reset/repositories.ts:28-137`, `packages/contracts/src/product-reset/jira.ts:115-122`, `packages/contracts/src/product-reset/execution.ts:72-83` |
| `z.enum` declarations | 9 | status, stage, author, primitive, capability, and runner vocabularies |
| `z.discriminatedUnion` declarations | 6 | jobs, conversation, runner capability, execution result, approval outcome |
| Internal PG Zod declarations | 7 | Six independent schemas plus `packages/core/src/product-reset/infra/pg/runnerPairings.ts` capability alias |
| Product Reset tables in `packages/core/migrations/001_init.sql` | 13 | `packages/core/migrations/001_init.sql:3-475` |
| Migration ledger table | 1 | `packages/core/src/migrate.ts:18-23` |
| PK / UNIQUE / FK / CHECK / column DEFAULT | 13 / 28 / 27 / 48 / 62 | `packages/core/migrations/001_init.sql`; 2 additional unique partial indexes are included in the index count. |

## Contract modules

| Module and declarations | Card + literal Scenario | State | Evidence / exclusion |
| --- | --- | --- | --- |
| `packages/contracts/src/product-reset/common.ts` — 5 schemas | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Contract limits reject values beyond the documented bounds” | implemented | `packages/contracts/src/product-reset/common.ts:1-31`; recursive JSON mechanics are grouped with the public limits. |
| `packages/contracts/src/product-reset/repositories.ts` — 14 schemas | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Repository identity, locator, and relative evidence rules are canonicalized before persistence” | implemented | `packages/contracts/src/product-reset/repositories.ts:8-158`; provider identity, owner/name pairing, mapping key, path, evidence unions. |
| `packages/contracts/src/product-reset/repositories.ts` refinement | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Repository evidence line ranges reject non-positive or inverted coordinates” | implemented | `packages/contracts/src/product-reset/repositories.ts:111-137`; negative, zero, fractional, and inverted ranges are explicit. |
| `packages/contracts/src/product-reset/jira.ts` — 14 schemas | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Jira patch and custom-field refinements distinguish empty patches from arbitrary JSON values” | observed-gap | `packages/contracts/src/product-reset/jira.ts:10-122`; top-level empty patch rejects, `customFields: {}` currently passes. |
| `packages/contracts/src/product-reset/conversation.ts` — 5 schemas | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Contract enums and discriminated unions reject undeclared literals” | implemented | `packages/contracts/src/product-reset/conversation.ts:1-44`; question/answer branches and author/status literals. |
| `packages/contracts/src/product-reset/collaborative-edit.ts` — 12 schemas | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Optional and nullable fields preserve omission versus explicit null” | implemented | `packages/contracts/src/product-reset/collaborative-edit.ts:18-120`; lifecycle enum, proposal, approval union, nullables. |
| `packages/contracts/src/product-reset/agent-jobs.ts` — 19 schemas | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Contract limits reject values beyond the documented bounds” | implemented | `packages/contracts/src/product-reset/agent-jobs.ts:30-169`; lease, claim, context, result, error and collection limits. |
| `packages/contracts/src/product-reset/execution.ts` — 11 schemas | [DM-008](../domain/DM-008-execution-lifecycle.feature) — “Mismatched delivery evidence is rejected” | implemented | `packages/contracts/src/product-reset/execution.ts:16-101`; stage literal, result union, delivery refinement. |
| `packages/contracts/src/product-reset/runner.ts` — 13 schemas | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Contract limits reject values beyond the documented bounds” | implemented | `packages/contracts/src/product-reset/runner.ts:13-82`; canonical Zod cardinality/item shape is distinct from SQL. |
| `packages/contracts/src/wire/apiError.ts` — 1 schema | [CP-006](../control-plane/CP-006-loading-errors-typed-client.feature) — “An API error has the public error shape” | implemented | `packages/contracts/src/wire/apiError.ts:1-8`; strict envelope, unconstrained code/message strings. |
| `packages/contracts/src/wire/projectAdmin.ts` — 8 schemas | [CP-006](../control-plane/CP-006-loading-errors-typed-client.feature) — “A response contains an unknown field”; [CP-007](../control-plane/CP-007-http-api-surface.feature) — “An admin lists CollaborativeEdit sessions with supported filters”; [GAP-009](../gaps/GAP-009-configuration-and-schema-safety.feature) — “An arbitrary integration config value is returned intact” | implemented/observed-gap | `packages/contracts/src/wire/projectAdmin.ts:1-61`; manual query parsers are a separate strict boundary, and the integration config safety limit is explicit. |
| Manual session/repository query parsers | [CP-007](../control-plane/CP-007-http-api-surface.feature) — “An admin lists CollaborativeEdit sessions with supported filters”; “An admin lists repository mappings with an enabled filter” | implemented | `packages/server/src/http/routes/productReset.ts:31-83`; intentionally excluded from Zod declaration count. |

## Refinements, unions, limits, and internal schemas

| Restriction | Card + literal Scenario | State | Evidence |
| --- | --- | --- | --- |
| Six contract refinements | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Contract enums and discriminated unions reject undeclared literals” | implemented | `packages/contracts/src/product-reset/repositories.ts:28-137`, `packages/contracts/src/product-reset/jira.ts:115-122`, `packages/contracts/src/product-reset/execution.ts:72-83`; all refinement sites are grouped by observable rejection. |
| Six discriminated unions and nine enums | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Contract enums and discriminated unions reject undeclared literals” | implemented | `packages/contracts/src/product-reset/`; branch-specific behavior is also exercised by DM-004, DM-005, DM-007, DM-008, and RT-001. |
| PG question/answer payload schemas | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Persistence Zod schemas bound question, answer, evidence, capability, and provider payload columns” | implemented | `packages/core/src/product-reset/infra/pg/conversationTurns.ts:9-13,91-130`; strict answer object, expectedAnswer/evidence bounds. |
| PG evidence/capability schemas | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Persistence Zod schemas bound question, answer, evidence, capability, and provider payload columns” | implemented | `packages/core/src/product-reset/infra/pg/collaborativeEditSessions.ts:12`, `packages/core/src/product-reset/infra/pg/runnerRegistrations.ts:10`, `packages/core/src/product-reset/infra/pg/runnerPairings.ts:14`. |
| PG Jira outbox schemas | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Raw SQL can bypass nested persistence schemas while retaining JSON object checks” | observed-gap | `packages/core/src/product-reset/infra/pg/outboxJobs.ts:11-18,131-194`; raw SQL does not invoke nested Zod schemas. |
| JSON idempotency comparison | [DM-012](../domain/DM-012-persistence-seams-and-invariants.feature) — “The CollaborativeEdit UoW rejects a reused job or outbox key with different ownership” | implemented | `packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.ts:99-101,518-580`; `packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.test.ts:1-16` verifies key-order-insensitive equality and changed arrays/values. |
| Read model bounds and nullables | [DM-009](../domain/DM-009-read-models-and-contracts.feature) — “Public collection limits remain bounded by contract”; “Optional and nullable read fields preserve their documented shape” | implemented | `DM-009` additions; source schemas listed above. |

## SQL tables, relationships, indexes, checks, and defaults

| SQL surface | Card + literal Scenario | State | Evidence |
| --- | --- | --- | --- |
| Baseline table inventory | [DM-011](../domain/DM-011-migrations-and-database-safety.feature) — “The baseline table inventory is project-native and excludes retired stores” | implemented | `packages/core/migrations/001_init.sql:3-475`, `packages/core/src/migrations.test.ts:12-47`; 13 Product Reset tables, ledger created by runner. |
| Migration path, order, ledger, transaction, rollback | [DM-011](../domain/DM-011-migrations-and-database-safety.feature) — “Migration files are discovered beside the module and applied in filename order”; “Each new migration is transactional and already-applied files are skipped”; “Migration transaction behavior is implemented but not exercised by migration unit tests” | implemented/observed-gap | `packages/core/src/migrate.ts:6-63`; the migration unit-test limitation is explicitly recorded. |
| DATABASE_URL and test DB guard | [DM-011](../domain/DM-011-migrations-and-database-safety.feature) — “The migration entrypoint requires a database URL”; “A missing or non-test database URL skips integration tests”; “The explicit test override permits a named non-test database” | implemented | `packages/core/src/db.ts:1-10`, `packages/core/src/integrationTestGuard.ts:1-30`, corresponding tests. |
| Meaningful column defaults | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “SQL defaults establish initial Product Reset state” | implemented | `packages/core/migrations/001_init.sql:3-475`; Scenario Outline enumerates provider/status/version/attempt/limit/config/metadata defaults. Generated UUIDs and timestamps are mechanical defaults grouped in the same SQL evidence. |
| Project/integration/Jira compound FKs and cascades | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Compound project foreign keys preserve ownership and declared cascades” | implemented | `packages/core/migrations/001_init.sql:15-90,97-207`; project identity is carried through composite parent references. |
| Conversation/job/runner/repository/outbox FKs and restrict/cascade behavior | [DM-011](../domain/DM-011-migrations-and-database-safety.feature) — “Project ownership and dependent rows are constrained by compound relations” | implemented | `packages/core/migrations/001_init.sql:208-475`; all 27 `REFERENCES` edges are covered by the grouped relationship scenario. |
| UNIQUE constraints and partial unique indexes | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Unique and partial indexes serialize identity and concurrency effects” | implemented | `packages/core/migrations/001_init.sql:5-45,50-90,133-475`; includes project identities, idempotency keys, pairing hashes, open question and one-answer indexes. |
| Stage/status/version/subject/lease/proposal/publication/check clauses | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “SQL checks cover declared lifecycle, payload, lease, and identity predicates” | implemented | `packages/core/migrations/001_init.sql:50-475`; 48 CHECK clauses grouped by their observable rejection classes. |
| Conversation FK target type/open state | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “Conversation foreign keys require id and session but not question type or open state” | observed-gap | `packages/core/migrations/001_init.sql:208-249`; exact hardening target is [GAP-009](../gaps/GAP-009-configuration-and-schema-safety.feature) — “Conversation reference constraints reject non-question or closed targets”. |
| Raw status/proposal combinations and attempts/max_attempts | [DM-012](../domain/DM-012-persistence-seams-and-invariants.feature) — “SQL does not enforce every status and proposal combination”; “SQL allows attempts above max_attempts unless the worker query filters them” | observed-gap | `packages/core/migrations/001_init.sql:97-174,254-314,416-475`; canonical worker/application guards remain separately covered by DM-005/DM-007. |
| Raw outbox nested payload semantics | [DM-012](../domain/DM-012-persistence-seams-and-invariants.feature) — “A raw outbox payload is checked as an object but not as a provider patch” | observed-gap | `packages/core/migrations/001_init.sql:416-475`, `packages/core/src/product-reset/infra/pg/outboxJobs.ts:11-18,131-194`; target is [GAP-009](../gaps/GAP-009-configuration-and-schema-safety.feature) — “Every outbox persistence entry point validates nested provider payloads”. |
| Runner capability SQL/Zod parity | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “SQL runner and repository predicates are weaker than their canonical contracts” | observed-gap | `packages/core/migrations/001_init.sql:331-353`, `packages/core/src/product-reset/infra/pg/runnerRegistrations.ts:10`, `packages/contracts/src/product-reset/runner.ts:13-82`; target is [GAP-009](../gaps/GAP-009-configuration-and-schema-safety.feature) — “SQL and Zod enforce the same runner and repository limits”. |
| Repository identity SQL/contract parity | [DM-014](../domain/DM-014-contract-and-sql-boundaries.feature) — “SQL runner and repository predicates are weaker than their canonical contracts” | observed-gap | `packages/core/migrations/001_init.sql:385-409`, `packages/contracts/src/product-reset/repositories.ts:19-99`; SQL checks provider/full-name/mapping-key but not all contract bounds. |

## Configuration and public-DTO safety gaps

| Boundary | Card + literal Scenario | State | Evidence |
| --- | --- | --- | --- |
| Integration config leakage | [GAP-009](../gaps/GAP-009-configuration-and-schema-safety.feature) — “An arbitrary integration config value is returned intact”; [GAP-009](../gaps/GAP-009-configuration-and-schema-safety.feature) — “Provider-specific integration config is projected without secret-bearing values” | observed-gap / future-target | `packages/core/src/projects.ts:231-245,274-280,326-347`, presenter `packages/server/src/http/presenters/projectIntegrations.ts:7-19`, wire schema `packages/contracts/src/wire/projectAdmin.ts:16-27`. |
| API-key organization/project pair | [GAP-003](../gaps/GAP-003-authorization-hardening.feature) — “The current API-key schema does not bind project scope to organization scope” | observed-gap | `packages/core/migrations/001_init.sql:50-62`, `packages/core/src/auth.ts:45-112`; future core authorization scenarios remain in GAP-003. |
| Runner numeric/token/args parity | [GAP-009](../gaps/GAP-009-configuration-and-schema-safety.feature) — “Runner positive-number and token parsing is more permissive than contract limits”; [GAP-009](../gaps/GAP-009-configuration-and-schema-safety.feature) — “Runner configuration applies strict numeric, token, and argument normalization” | observed-gap / future-target | `packages/runner/src/product-reset/config.ts:113-242`, `packages/contracts/src/product-reset/runner.ts:29-70`; RT-001/RT-008 cover current runner behavior. |
| Generic URL protocol/authority policy | [GAP-009](../gaps/GAP-009-configuration-and-schema-safety.feature) — “Generic URL parsing accepts syntax that provider boundaries may reject”; [GAP-009](../gaps/GAP-009-configuration-and-schema-safety.feature) — “Public provider URLs require safe protocol and authority policy” | observed-gap / future-target | `packages/contracts/src/product-reset/jira.ts:61-80`, `packages/contracts/src/product-reset/repositories.ts:20-27,139-145`, `packages/contracts/src/product-reset/execution.ts:61-64`, `packages/adapter-kit/src/index.ts:15-20`. |

## Explicit mechanical exclusions

- Type aliases, `z.infer` declarations, and re-export-only barrels have no
  independent parse/output behavior; their owning schema row is the evidence.
- Recursive implementation details of `JsonValueSchema` and ADF nodes are
  represented by the strict JSON/ADF scenarios, not by separate implementation
  cards.
- Non-unique indexes are query-performance structures without independent
  output/state semantics; unique and partial indexes remain explicitly mapped.
- Generated UUIDs, `now()` timestamps, and repetitive `NOT NULL` columns are
  grouped in the SQL defaults/relationship scenarios rather than duplicated per
  table.
- `sameJson` is not omitted: its observable idempotency behavior is mapped to
  DM-012 and its unit test evidence above.
- Integration guard helpers, integration-management wrappers, and presenters
  are mapped to DM-011/DM-002/DM-009 rows; they are not treated as separate
  domain capabilities.
