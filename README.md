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

## Source Of Truth Notes

- Runtime configuration lives in Postgres, not project Markdown files.
- External credentials are stored as encrypted project integration credentials.
- Do not commit customer tokens, API tokens, webhook secrets, or generated docs
  mirrors.
- Markdown docs previously stored under `docs/` were migrated to Confluence and
  removed to avoid stale parallel documentation.
