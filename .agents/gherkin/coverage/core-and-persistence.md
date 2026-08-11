# Core and persistence coverage matrix

This is a source-first coverage index for packages/core, the non-HTTP server
composition/outbox runtime, migrations, and their observable contracts. It is
deliberately narrower than an implementation inventory: a private row mapper
or JSON helper is omitted when its behavior is only observable through the
public application/transport scenario that owns it.

Status meanings:

- IMPLEMENTED: the current canonical path and evidence are represented by the
  referenced scenario.
- PARTIAL: the scenario is true only for one boundary (usually HTTP or the
  canonical UoW) and the current seam is called out.
- GAP/CURRENT: the current deficiency is described as observed behavior.
- GAP/TARGET: the desired hardening behavior is explicitly not claimed as
  implemented.
- UNMAPPED: no current scenario exists for the behavior and a new card or
  scenario is still required.

## Public core barrels and top-level modules

| Surface | Card and exact scenario | Status | Evidence and boundary |
| --- | --- | --- | --- |
| core index exports project CRUD, integration CRUD, auth, Product Reset service, provider selection, and publication helpers | DM-001 Direct core project listing; DM-002 Credential resolution and provider failures; DM-003 Post-claim context failures; DM-006 Raw outbox idempotency collision; DM-008 Execution completion; DM-010 API-key scenarios | PARTIAL | packages/core/src/index.ts:1-45 exports the application surface, while deep PG repositories are intentionally not barrel exports. HTTP authorization is not a substitute for core policy. |
| infra barrel exports pool/transaction/migrate/test guard, integration credential reads, UoW/persistence, and outbox primitives | DM-011 Migration scenarios; DM-012 raw/canonical scenarios; DM-013 unknown kind; GAP-006 raw invariant targets | PARTIAL | packages/core/src/infra.ts:1-21. Raw functions remain reachable from deep modules and do not all carry UoW invariants. |
| API-key creation and bearer verification | DM-010 API key creation; bearer lookup; development fallback; persisted-key cache | IMPLEMENTED plus GAP/CURRENT organization seam | packages/core/src/auth.ts:1-113; packages/core/migrations/001_init.sql:98-119. The token cache is module-lifetime state. |
| Project CRUD, slug lookup, ordering, integration CRUD, enabled-provider listing, credential lookup | DM-002 provisioning/credentials/provider selection; DM-001 direct list/assertion; GAP-003 direct-core behavior; GAP-005 credentialsRef | PARTIAL | packages/core/src/projects.ts:1-419. listProjects and enabled-provider listing are not organization-filtered; credentialsRef is stored but not resolved. |
| Project provisioning and integration management application wrappers | DM-002 provisioning and rollback; DM-002 credential resolution | IMPLEMENTED/PARTIAL | packages/core/src/application/projectProvisioning.ts:26-43; packages/core/src/application/projectIntegrationManagement.ts:1-62. Provisioning is atomic, but no organization policy is added by these wrappers. |
| AES credential encryption/decryption | DM-002 credential DTO; DM-002 encrypted credential failure | IMPLEMENTED/PARTIAL | packages/core/src/credentials.ts:1-58. Bad key/ciphertext/JSON failures are raw crypto/JSON errors rather than a dedicated public error. |
| Pool construction and generic transaction wrapper | DM-011 migration URL requirement; GAP-006 stale version/rollback target | PARTIAL | packages/core/src/db.ts:1-27. BEGIN/COMMIT/ROLLBACK/release are present; rollback failure can mask the original exception. |
| Migration entrypoint | DM-011 module-relative path; ordered/idempotent application; DATABASE_URL | IMPLEMENTED | packages/core/src/migrate.ts:1-86; packages/core/src/migrations.test.ts:1-58. The path is based on import.meta.url, not cwd. |
| Integration-test database guard | DM-011 missing/non-test DB and explicit override | IMPLEMENTED | packages/core/src/integrationTestGuard.ts:1-30; packages/core/src/integrationTestGuard.test.ts:1-44. Missing DATABASE_URL still skips with override. |
| Core public type/error barrels | DM-003 lifecycle, DM-004 conversation, DM-005 proposal, DM-006 publication, DM-007 jobs, DM-008 execution | IMPLEMENTED/PARTIAL | packages/core/src/types.ts:1-42; packages/core/src/errors.ts:1-22. Error classes not emitted by a public path are not treated as separate observable capabilities. |

## Product Reset domain and application

| Surface | Card and exact scenario | Status | Evidence and boundary |
| --- | --- | --- | --- |
| Domain transition graph and legal stage/status values | DM-003 illegal terminal transition; DM-005 valid proposal; DM-006 publication completion | IMPLEMENTED for domain/application | packages/core/src/product-reset/domain/transitions.ts:20-277. Raw PG transition helpers bypass this graph; DM-012 and GAP-006 cover that boundary. |
| Domain validation for question, answer, patch, evidence, and proposal | DM-004 invalid question/one open question; DM-005 valid/stale proposal; DM-009 patch/evidence contracts | IMPLEMENTED | packages/core/src/product-reset/domain/transitions.ts:86-277; packages/contracts/src/product-reset/collaborative-edit.ts:18-133, packages/contracts/src/product-reset/conversation.ts:8-50, packages/contracts/src/product-reset/jira.ts:61-122, packages/contracts/src/product-reset/execution.ts:16-113. Free-form strings remain separately unsanitized. |
| Domain result/error mapping | DM-009 provider/parser/transport taxonomy | PARTIAL | packages/core/src/product-reset/domain/result.ts; packages/core/src/product-reset/application/productResetService.ts:156-163. Most non-not-found domain failures collapse to conflict; generic persistence errors are not all typed. |
| Transaction adapter that aborts on a failed DomainResult | DM-003 enqueue rollback; DM-005 stale proposal | IMPLEMENTED | packages/core/src/product-reset/application/transaction.ts:8-35. Generic DB transaction caveat is GAP-006. |
| Runner capability matching | DM-001 empty capabilities; DM-007 claim scope; DM-008 execution claim | IMPLEMENTED on canonical service path | packages/core/src/product-reset/application/runnerCapabilities.ts:3-16; productResetService.ts:312-355. Direct raw registration helpers are narrower than the service. |
| startCollaborativeEdit | DM-003 business start; technical start; repeat start; Jira mismatch; rollback | IMPLEMENTED | packages/core/src/product-reset/application/useCases.ts:343-465; packages/core/src/product-reset/application/useCases.test.ts:433-554. Jira is read before the atomic UoW. |
| claim/complete agent job for CollaborativeEdit | DM-003 queued-to-agent-working; DM-004 question/proposal result; DM-007 lease/fence | IMPLEMENTED/PARTIAL | packages/core/src/product-reset/application/useCases.ts:467-669. Post-claim context failure can leave the session agent_working: DM-003 and GAP-002 current scenario. |
| answerQuestion | DM-004 human answer, replay, concurrent answers, foreign/closed question | IMPLEMENTED | packages/core/src/product-reset/application/useCases.ts:671-743; packages/core/src/product-reset/infra/pg/conversationTurns.ts:154-240. |
| approveProposal | DM-005 valid approval, Jira drift, CAS, exact/different replay | IMPLEMENTED/PARTIAL | packages/core/src/product-reset/application/useCases.ts:745-872. Read/PUT race without provider ETag is GAP-005. |
| retryPublish, markPublishCompleted, markPublishFailed | DM-006 completion/replay/dead-letter; GAP-002 internal retry | IMPLEMENTED internally; public retry GAP/CURRENT | packages/core/src/product-reset/application/useCases.ts:878-1111. retryPublish is not on the public service, HTTP client, or UI. |
| ProductResetApplicationService public methods | DM-001 actor/capability; DM-003/004/005 lifecycle; DM-007 jobs; DM-008 execution; GAP-003 | PARTIAL | packages/core/src/product-reset/application/productResetService.ts:130-553. Project assertions check existence; core does not independently enforce org/role. |
| ProductReset persistence ports | DM-009 public reads; DM-007 jobs; DM-008 execution; GAP-001/004 result/provenance gaps | PARTIAL | packages/core/src/product-reset/application/persistence.ts; no reject/cancel/retry/provenance/result-delivery operation exists in the port. |

## PostgreSQL persistence repositories

| Repository surface | Card and exact scenario | Status | Evidence and boundary |
| --- | --- | --- | --- |
| CollaborativeEdit session row mapping, raw create/get/list/transition/save/publication | DM-003 lifecycle; DM-005 proposal; DM-006 publication; DM-012 raw enum transition and CAS | PARTIAL | packages/core/src/product-reset/infra/pg/collaborativeEditSessions.ts:1-770. Raw transition is SQL-enum/expected-status only; application save uses version CAS but raises a generic concurrent error. |
| CollaborativeEdit UoW session/work-item/conversation/job/outbox adapters | DM-003 atomic start; DM-004 answer; DM-005 approval; DM-006 ownership; DM-007 idempotency | IMPLEMENTED canonical path | packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.ts:1-611; packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.integration.test.ts:123-164. It compares existing subject/payload before returning idempotent rows. |
| Conversation turns | DM-004 one unanswered, atomic answer, replay/concurrency | IMPLEMENTED | packages/core/src/product-reset/infra/pg/conversationTurns.ts:1-280; migration 001_init.sql:210-267. Partial unique indexes and parent locking serialize answers. |
| Agent jobs enqueue/claim/heartbeat/success/failure | DM-007 matching key, SKIP LOCKED, fence, retry/nonretry; DM-012 raw conflict | PARTIAL | packages/core/src/product-reset/infra/pg/agentJobs.ts:38-320. Raw ON CONFLICT returns existing without comparing subject/payload; canonical UoW is stricter. |
| Outbox enqueue/claim/ack/fail/retry/dead-letter | DM-006 publication; DM-012 raw conflict/retry reset; DM-013 recognized kinds | PARTIAL | packages/core/src/product-reset/infra/pg/outboxJobs.ts:1-369. Raw retry resets attempts to zero; raw enqueue does not compare conflict payload; result revision/hash is required for Jira success. |
| Jira work-item upsert/read/revision | DM-003 canonical snapshot; DM-009 Jira identity; DM-012 identity conflict; GAP-007 | IMPLEMENTED/PARTIAL | packages/core/src/product-reset/infra/pg/jiraWorkItems.ts:1-176. Existing external identity is not silently overwritten if integration/site/project/key changes; no approved-provenance relation exists. |
| Execution session create/read/transition/complete/fail | DM-008 create/claim/failure; DM-008 verifying-unreachable/raw failure | PARTIAL | packages/core/src/product-reset/infra/pg/executionSessions.ts:4-194. Raw transition accepts enum status; raw fail accepts any non-completed status; service directly completes/fails from running. |
| Project repository upsert/list/enabled mutation | DM-008 evidence/delivery; RT-002/RT-006 identity; DM-012 raw repository seam; GAP-004 membership | PARTIAL | packages/core/src/product-reset/infra/pg/projectRepositories.ts:1-156. Identity/mapping is persisted, but completion does not assert delivery membership and enabled mutation is not public. |
| Runner pairing creation/exchange/consumption | RT-001 pairing, one-time code, rotation, capability | IMPLEMENTED | packages/core/src/product-reset/infra/pg/runnerPairings.ts:1-223; runner pairing tests. Hash/expiry/consumption and project-scoped runner/API key creation are transactional. |
| Runner registration/upsert/get/heartbeat/status | RT-001 capability/heartbeat; DM-012 raw revoke seam; GAP-008 runner telemetry | PARTIAL | packages/core/src/product-reset/infra/pg/runnerRegistrations.ts:1-189. Public service checks API-key ownership/capability; deep status/revocation is not a public operation. |
| Product Reset persistence composition | DM-007 claims; DM-008 execution; DM-009 read models; GAP-004 result/provenance | PARTIAL | packages/core/src/product-reset/infra/pg/productResetPersistence.ts:1-432. It creates execution from a Jira snapshot without a durable approved CollaborativeEdit link and persists no deliveries/results read model. |
| Common PG JSON/row/limit helpers | DM-004/007/008 strict contract outcomes; DM-012 persistence | IMPLEMENTED only through callers | packages/core/src/product-reset/infra/pg/common.ts:4-29. Private parsing helpers are not separate public behavior. |

## Migration coverage

| SQL area | Card and exact scenario | Status | Evidence |
| --- | --- | --- | --- |
| Organizations, projects, names/slugs, project cascade | DM-002 provisioning; DM-001 direct listing; DM-011 project ownership constraints; GAP-003 | PARTIAL | packages/core/migrations/001_init.sql:1-45. HTTP filters workers, while core listProjects is global. |
| Integrations, encrypted credential columns, enabled/provider uniqueness | DM-002 credential DTO/provider selection; GAP-005 credentialsRef; DM-011 compound relations | IMPLEMENTED/PARTIAL | packages/core/migrations/001_init.sql:47-67. credentialsRef has no resolver. |
| API keys and role/capability fields | DM-010 creation/lookup; GAP-003 org policy | IMPLEMENTED/PARTIAL | packages/core/migrations/001_init.sql:98-119. No compound org/project FK for API-key scope. |
| Jira work items and composite integration/project FK | DM-003 snapshot; DM-009 identity; DM-012 identity conflict | IMPLEMENTED | packages/core/migrations/001_init.sql:69-90. |
| CollaborativeEdit and Execution session checks/status/version | DM-003/005/006; DM-008; DM-011 checks; DM-012 raw transitions | PARTIAL | packages/core/migrations/001_init.sql:121-199. SQL checks prevent malformed groups but do not implement domain transition graphs. |
| Conversation uniqueness and one open question | DM-004; DM-011 uniqueness scenario | IMPLEMENTED | packages/core/migrations/001_init.sql:210-267. |
| Agent jobs subject/primitive/stage/payload/lease checks | DM-007; DM-011 invariant scenario; DM-012 raw seam | IMPLEMENTED/PARTIAL | packages/core/migrations/001_init.sql:300-386. |
| Runners, pairings, repositories | RT-001; RT-002/006; DM-011 relational checks; GAP-006 | IMPLEMENTED/PARTIAL | packages/core/migrations/001_init.sql:268-299,330-386. |
| Outbox subjects, kinds, Jira base/result revision/hash, lease | DM-006; DM-011 invariant scenario; DM-013 unknown kind; GAP-006 | IMPLEMENTED/PARTIAL | packages/core/migrations/001_init.sql:387-485. Generic kinds are durable but not processed by the Product Reset worker. |
| Missing approved-issue provenance and delivery/result tables | DM-008 no provenance; DM-009 execution read; GAP-001/004 | GAP/CURRENT | packages/core/migrations/001_init.sql:181-201, no execution delivery/provenance tables. |

## Non-HTTP server composition and worker runtime

| Surface | Card and exact scenario | Status | Evidence and boundary |
| --- | --- | --- | --- |
| Jira composition: enabled integration/site matching, credential lookup, adapter errors | DM-002 provider selection; DM-009 taxonomy; RT-004/006; GAP-005 credentialsRef | PARTIAL | packages/server/src/http/productResetServiceImpl.ts:57-116. It filters project after a global provider listing and collapses adapter read errors to Product Reset conflict. |
| Confluence read-through selection and ephemeral context | DM-009 structured context; RT-005 page context; DM-002 provider ambiguity | IMPLEMENTED/PARTIAL | packages/server/src/http/productResetServiceImpl.ts:118-143. Selected page content may flow ephemerally to runner; it is not a persisted parallel artifact. |
| GitHub identity composition and provider error normalization | DM-002 canonical GitHub; RT-006 taxonomy | IMPLEMENTED/PARTIAL | packages/server/src/http/productResetServiceImpl.ts:151-168. Official adapter identity validation remains distinct from server conflict normalization. |
| Workspace URL factory and server composition | DM-009 workspace/detail; GAP-005/GAP-007 unsafe URL | PARTIAL | packages/server/src/http/productResetServiceImpl.ts:73-84; packages/server/src/app.ts:30-100. Composition validates protocol but outbox/provider URL checks are broader. |
| Jira workspace-link and issue-update processor | DM-006 link/patch/replay/dead-letter/redaction; GAP-005 URL/race; GAP-007 token/free-form data | IMPLEMENTED/PARTIAL | packages/server/src/productResetOutbox.ts:36-349. Completion precedes ack; no provider conditional ETag; sanitizer is class/pattern limited. |
| Standalone outbox worker | DM-013 interval/import/single-flight/sequential/unknown kind/stop; GAP-008 runtime | IMPLEMENTED/PARTIAL | packages/server/src/outboxWorker.ts:1-90; packages/server/src/outboxWorker.test.ts:7-40. stop clears timer/ends owned pool without awaiting in-flight processing. |
| HTTP server entrypoint and shutdown | DM-013 HTTP/standalone separation; GAP-008 startup validation order/shutdown | PARTIAL | packages/server/src/main.ts:1-31. It does not start the outbox worker and creates the pool before validating AGENTBOARD_PUBLIC_URL. |
| HTTP client transport used by runner/client | GAP-008 no timeout/telemetry; DM-009 transport envelope | GAP/CURRENT | packages/api-client/src/http.ts:27-75. fetch has no abort deadline, retry, or backoff. |
| Customer runner polling/child process boundary | RT-002/RT-003/RT-007; GAP-005; GAP-008 | PARTIAL | packages/runner/src/product-reset/entrypoint.ts:12-35; packages/runner/src/product-reset/process.ts:89-143. Child timeout exists and known AgentBoard tokens are scrubbed, but polling errors are silently caught and environment allowlist/path canonicalization remain gaps. |

## Tests and intentionally excluded implementation detail

Walking-skeleton and integration evidence is attached to the cards rather than
duplicated here: packages/server/src/productResetWalkingSkeleton.integration.test.ts,
packages/server/src/productResetComposition.integration.test.ts,
packages/core/src/product-reset/infra/pg/productResetPersistence.integration.test.ts,
packages/core/src/product-reset/infra/pg/collaborativeEditUnitOfWork.integration.test.ts,
and packages/core/src/core.integration.test.ts cover the canonical database and
composition paths. Contract boundaries are exercised by
packages/contracts/src/product-reset/product-reset.test.ts, listed here without
trailing punctuation so the evidence path remains machine-checkable.

The following are not separate rows because they have no independent
observable contract: private rowTo DTO mappers, stable JSON/hash helper
implementations, SQL parameter ordering, and error-class constructors whose
only behavior is already represented by DM-009 transport or DM-012 persistence
scenarios. They remain evidence inside the owning card.

The remaining current gaps are deliberately not presented as successful
behavior: organization authorization in direct core callers (DM-001/GAP-003),
credentialsRef resolution (DM-002/GAP-005), reject/cancel/public retry
(GAP-002), verifying and Execution result/provenance persistence
(DM-008/GAP-004), raw persistence hardening (DM-012/GAP-006), Jira no-op/URL/
redaction safety (GAP-007), and bounded runtime operations (DM-013/GAP-008).
