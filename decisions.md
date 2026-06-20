# Decisions

Architectural decision log for the AgentBoard MVP. Source design: `agentboard-diseno-arquitectura.md`.

## From the design doc (adopted as-is)

> Superseding product direction: AgentBoard is now a SaaS orchestration product for existing customer work systems, not a local/developer-only headless tool and not a Jira/GitHub/Linear replacement. Legacy wording below about "no task-management UI" should be read as "do not recreate the customer's daily issue tracker"; the SaaS UI still owns project creation, integration setup, workflow mapping, observability, and orchestration operations.

1. **Headless core, UX-agnostic.** Trello/Jira/UI are adapters over a canonical task model + event bus. No task-management UI of our own.
2. **Logical state ≠ physical column.** Core knows only state ids (`ready-to-develop`); each adapter declares its mapping explicitly.
3. **Task vs Run.** Task = unit of business; Run = unit of execution/audit/cost. One task, N runs.
4. **Postgres for everything** — tasks, events, queues, dedup. No Redis/Kafka. Queue concurrency via `SELECT ... FOR UPDATE SKIP LOCKED`.
5. **Idempotency from day 1.** Run dedup key `task_id + trigger_event_id + workflow`, materialized as a unique constraint — re-delivered webhooks/double moves can't launch duplicate agents.
6. **Lease with TTL** (default 60 min, renewable) unifies humans and agents as claimable workers; dead workers auto-release by expiry.
7. **CLI with structured output as the agent contract, not MCP.** `--json` everywhere, semantic exit codes, NDJSON streaming for `watch`.
8. **The protocol is invariant; the state graph and workflows are config.** Workers stay interchangeable across boards.
9. **Core never executes agents.** External runners (self-hosted model) claim runs and execute; managed runners use the same interface.
10. **SSE, not WebSockets.** One-directional event streaming is all we need.
11. **Jira Cloud first, near-unidirectional** (Jira→core; core writes back only comments). Explicit status mapping required, never inferred.
12. **API keys per workspace + scoped tokens.** No own OAuth.
13. **`WAITING_ON_HUMAN` as run status, not task state**: the run ends, the lease is released, the task parks; a human reply spawns a fresh run with accumulated context. Clarification = N short runs.
14. **No `Intent`/`Policy` fields in the canonical model** (over-design); `Context` yes — versioned context docs are what workers receive on claim.

## Made during implementation

15. **TypeScript + Node 22, pnpm workspaces monorepo** (`core`, `server`, `cli`, `runner`, `adapter-jira`). Boring, single-language, every consumer of the CLI contract can read the source. Build with plain `tsc -b` project references; no bundler.
16. **Fastify for HTTP**, `pg` driver raw SQL (no ORM — the queue/dedup semantics ARE specific SQL; an ORM would hide the load-bearing parts), `zod` for DSL schema, `commander` for CLI.
17. **State ids are kebab-case strings** exactly as written in the YAML (`ready-to-develop`), not normalized to constants. The config is the source of truth; core stores what it's given.
18. **Task keys are board-scoped** (`SOFT-12`), allocated from a counter on the board row. All external references (CLI, API, runner) use keys; uuids stay internal.
19. **Trigger policy runs in the same transaction as the mutation that fired it** (move/create/comment). A move that creates a run either commits both or neither — no orphan transitions.
20. **Webhook idempotency is two-layered**: delivery-level (`processed_webhooks` PK swallows replays) + semantic (run dedup key catches duplicates that arrive as distinct deliveries).
21. **Jira webhook responses are always 200** (Jira retries non-2xx; a poison payload must not cause a retry storm). Failures are recorded as events instead.
22. **Echo-loop prevention via `[agentboard]` comment marker**: outbound mirrored comments carry it; inbound comments starting with it are dropped.
23. **`exit.requires` is advisory metadata in the MVP** (stored, validated, shown to workers/UI); enforcement = the human doing the approving `move`. Hard enforcement needs an approvals model — post-MVP.
24. **In-flight migration on `apply`**: removing a state that holds tasks is rejected unless the request maps orphaned states to targets; the bulk-move + config swap is atomic and does NOT fire on_enter triggers.
25. **Event tailing by polling Postgres (1s) behind SSE**, no LISTEN/NOTIFY yet — fewer moving parts; the SSE interface won't change when it's added.
26. **UI is dependency-free static files** served by the server. A build step for a read-only control plane is unjustified at this stage.
27. **Auth bootstrap**: `AGENTBOARD_DEV_TOKEN` accepted as admin only while the `api_keys` table is empty; real keys via `create-key` script, sha256-hashed, shown once.
28. **Runner waiting-on-human handshake is a file** (`.agentboard/waiting-on-human` in the worktree): agent-agnostic — any CLI agent can write a file; no protocol coupling to a specific agent framework.
29. **Docs in English**, design doc remains in Spanish as the source artifact.
30. **Dev Postgres on port 5433** via docker compose (avoids colliding with a local 5432 install). Tests: pure-logic unit tests run anywhere; DB integration tests require `DATABASE_URL` and skip themselves otherwise.

## Hardening from adversarial review (post-MVP pass)

A multi-agent review (concurrency / spec / security / simplicity dimensions, each finding adversarially verified) confirmed and fixed 14 real issues. The load-bearing ones:

31. **All lease/state writes must be atomic in SQL, never read-then-write.** `claimTask` was a TOCTOU race (SELECT → check in Node → UPDATE by id) letting two workers hold one lease. Fixed to a single `UPDATE ... WHERE key=$ AND (claimed_by IS NULL OR claimed_by=$worker OR lease_expires_at < now()) RETURNING *`, `ConflictError` on 0 rows — same shape `claimNext` already used.
32. **State transitions lock the task row.** `doMoveTask`/`doCompleteTask` now `SELECT ... FOR UPDATE`; two concurrent moves can't both pass `allowedTransitions` and emit two `task.state_changed` events + two runs (the run dedup key can't catch them — each transaction inserts a distinct event id).
33. **`finishRun` is transactional.** The run-status UPDATE and the task lease release now commit together; a crash between them no longer parks a task with a held lease.
34. **`releaseTask` checks ownership** (`AND (claimed_by=$worker OR claimed_by IS NULL)`, `ConflictError` otherwise) — a worker can't drop another's lease.
35. **Webhook idempotency needs a stable provider id.** Dropped the `Date.now()` fallback in `deriveDeliveryId` (it defeated the dedup guard on re-delivery); returns null → HTTP 400 when no stable id is derivable. `issue_updated` create path also catches unique-violation and re-fetches, for concurrent deliveries of an unknown issue.
36. **Webhook auth fails closed.** Unset `JIRA_WEBHOOK_SECRET` + empty `?secret=` no longer passed the timing-safe compare (empty-vs-empty) — explicit 401 when the secret is unconfigured.
37. **Runner sanitizes context-doc filenames** with `basename()` before writing to the worktree (path traversal via a doc named `../../etc/...`).
38. **Dev-token bootstrap uses `timingSafeEqual`** over the hashes, and the empty-table `COUNT(*)` check is cached after the first real key exists (not run on every request).
39. **`boards/apply` honors the `migrate` body param** and maps `MigrationNeededError` → 422 `migration_needed` (was silently dropped → 500). The in-flight-migration contract (decision 24) is now actually reachable over HTTP.
40. **Open item (not fixed):** no max-size enforcement on caller-supplied `output`/event payloads — needs a product call on truncation vs. limit before adding a migration. Tracked, not yet addressed.

## SaaS Product Direction

41. **AgentBoard is a SaaS orchestration layer, not a Jira replacement.** Customers connect existing systems such as Jira, GitHub, or Linear. AgentBoard stores canonical mirrored task records for orchestration, but external systems can remain the customer's day-to-day work UI.
42. **Projects are the product concept; boards are transitional execution internals.** `organizations`, `projects`, and `project_integrations` exist now; `projects.board_id` bridges into the legacy board-backed runner/queue/task execution model during migration.
43. **Database is the SaaS source of truth for orchestration config.** YAML is acceptable for built-in template authoring, local fixtures, admin import/export, and debugging. Customers must not manage one YAML file per project.
44. **Project creation belongs in UI/API.** Target flow: create project, select workflow template, connect integration, map external statuses/events, then ingest/mirror work through that integration.
45. **Tenancy remains a launch blocker even after the first project tables.** Remaining work: memberships, project-scoped auth, scoped task/external-id uniqueness, and project/org filters across list/read/mutation/event/runner paths.
46. **First customer integrations are Jira and GitHub PRs.** Jira remains the first adapter to wire to `project_integrations`; GitHub PRs use provider key `github_prs` and are intentionally separate from GitHub Issues.
