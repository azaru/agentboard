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

Post-commit external effects (mirroring comments, publishing artifacts to
Confluence, opening GitHub PRs) are enqueued in Postgres outbox tables and
processed by a retryable scheduler. There are two ways to run it:

- **Embedded scheduler** (default): the HTTP server runs the scheduler in-process
  every `AGENTBOARD_OUTBOX_POLL_MS` ms (default `30000`). Convenient for local
  development and simple single-process deployments.
- **Dedicated worker** (production): run `pnpm outbox-worker` as a separate
  process and set `AGENTBOARD_OUTBOX_POLL_MS=0` on the HTTP server to disable the
  embedded scheduler and avoid double-processing.

**In production the dedicated worker is mandatory.** If the embedded scheduler is
disabled and no worker is running, **no** external effect is ever delivered and
AgentBoard silently diverges from Jira/GitHub/Confluence. The server logs its
active mode at startup and warns loudly when the embedded scheduler is off.

Jobs that exhaust their retry budget become dead-letters. They are surfaced per
project at `GET /v1/projects/:id/outbox-issues` and can be requeued with
`POST /v1/projects/:id/outbox-issues/:jobId/retry` (admin only).

## Product Metrics

Project metrics are available at `GET /v1/projects/:id/metrics?windowDays=N`
(admin only). `windowDays` is optional and defaults to 30.
The control-plane dashboard aggregate is available at
`GET /v1/projects/:id/dashboard?windowDays=N` (admin only) and combines metrics,
task state counts, recent runs, verify failures, outbox dead-letters, and memory
sync issues for the selected project.
Attended CLI adoption is available at
`GET /v1/projects/:id/adoption?windowDays=N` (admin only) and separates
`task.claimed` events by `payload.source` (`attended-cli`, `daemon`, or legacy
`unknown`).

Metric fields use `null` and `0` differently: `null` means the signal is not
available for that field, while `0` is a real zero measurement in the selected
window. `runToPrRate` is `null` when there are no runs, not `0`.
`prsVerifiedGreen` and `verifyPassRate` are `null` when no verification signal
exists in the window. `clarifyToPrMedianSeconds` is `null` when the window has
no qualifying clarify-to-PR cycle.

Agent usage metrics come from BYO agents via run finish payloads or
`.agentboard/usage.json`; AgentBoard does not estimate cost or tokens. Project
metrics expose `usage.runsReported`, token totals, average latency, cost, and
`usage.byAgentProfile`. Token and latency fields are `null` when no agent
reported them. Cost is aggregated only when all reports share one currency;
mixed currencies return `cost.amount: null`, `cost.currency: null`, and
`cost.mixedCurrency: true`.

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
