# Decisions

Architectural decision log for the AgentBoard MVP. Source design: `agentboard-diseno-arquitectura.md`.

## From the design doc (adopted as-is)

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

15. **TypeScript + Node 22, npm workspaces monorepo** (`core`, `server`, `cli`, `runner`, `adapter-jira`). Boring, single-language, every consumer of the CLI contract can read the source. Build with plain `tsc -b` project references; no bundler.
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
