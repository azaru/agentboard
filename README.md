# AgentBoard

AgentBoard is a SaaS orchestration layer for existing work systems. Jira, GitHub
PRs, Confluence, and future providers are adapters around a canonical model of
projects, tasks, runs, context, documentation, and workers.

## Official Documentation

The official project documentation lives in Confluence:

https://azaru.atlassian.net/wiki/spaces/SD/pages/524289/AgentBoard

The repository intentionally keeps only local bootstrap notes. Product,
architecture, API, adapter, worker, dogfooding, and agent guidance should be
updated in Confluence first.

## Local Development

Prerequisites: Docker, Node 22, and pnpm 10+.

Identity note: tasks are scoped to a project, and task keys are only unique
inside that project. CLI and runner flows require `--project` or
`AGENTBOARD_PROJECT`; worker payloads require `task.projectId`.

```sh
corepack enable
pnpm install
pnpm db:up
cp .env.example .env
pnpm build
pnpm db:migrate:dev
pnpm create-key:dev -- --name dev --role admin
pnpm start:dev
```

The local UI is served at:

```text
http://localhost:4000/ui/
```

Run tests with:

```sh
pnpm test
```

## Useful Commands

```sh
pnpm build
pnpm test:unit
pnpm db:migrate:dev
pnpm create-key:dev -- --name worker --role worker --project <project-id> --capabilities clarify
node packages/cli/bin/agentboard.js --help
node packages/runner/bin/agentboard-runner.js --help
```

### Runner resource limits

The runner enforces a per-command timeout, kills the child process group
(`SIGTERM` then `SIGKILL`) on timeout or shutdown, and caps retained output per
stream. It does not sandbox CPU or memory; those are the client environment's
responsibility through cgroups, `ulimit`, or container limits.

## Outbox & Background Effects

Post-commit external effects (mirroring comments, publishing curated
documentation to Confluence, opening GitHub PRs) are enqueued in Postgres outbox
tables and processed by the dedicated worker:

```bash
pnpm outbox-worker
```

The HTTP server only enqueues work. If the worker is not running, no external
effect is delivered and AgentBoard diverges from Jira/GitHub/Confluence. Set
`AGENTBOARD_OUTBOX_POLL_MS` on the worker process to change its poll interval
(default `30000`).

Jobs that exhaust their retry budget become dead-letters. They are surfaced per
project at `GET /v1/projects/:id/outbox-issues` and can be requeued with
`POST /v1/projects/:id/outbox-issues/:jobId/retry` (admin only).

## Control-Plane Dashboard

The control-plane dashboard aggregate is available at
`GET /v1/projects/:id/dashboard?windowDays=N` (admin only). `windowDays` is
optional and defaults to 30. The response combines metrics, task state counts,
recent runs, verify failures, outbox dead-letters, and memory sync issues for
the selected project.

Metric fields use `null` and `0` differently: `null` means the signal is not
available for that field, while `0` is a real zero measurement in the selected
window. `runToPrRate` is `null` when there are no runs, not `0`.
`prsVerifiedGreen` and `verifyPassRate` are `null` when no verification signal
exists in the window. `clarifyToPrMedianSeconds` is `null` when the window has
no qualifying clarify-to-PR cycle.

Agent usage metrics come from BYO agents via run finish payloads or
`.agentboard/usage.json`; AgentBoard does not estimate cost or tokens. Project
metrics expose `usage.runsReported`, token totals, average latency, and
`usage.byAgentProfile`. Token and latency fields are `null` when no agent
reported them. Cost accounting is intentionally outside the run usage contract.

The outbox/sync/comment-mirror plumbing is **frozen** and considered good enough
for the MVP. Introducing a new hand-rolled job type requires an explicit firm
decision recorded in [`.agents/decisions.md`](.agents/decisions.md) (#31) before
any code lands. If throughput ever demands scaling beyond Postgres, the upgrade
path starts with a Postgres-native job library (graphile-worker, pg-boss, or
River) — never Temporal or Redis by default, which would reopen decision #8.

## Source Of Truth Notes

- Runtime configuration lives in Postgres, not project Markdown files.
- External credentials are stored as encrypted project integration credentials.
- Do not commit customer tokens, API tokens, webhook secrets, or generated docs
  mirrors.
- Markdown docs previously stored under `docs/` were migrated to Confluence and
  removed to avoid stale parallel documentation.
