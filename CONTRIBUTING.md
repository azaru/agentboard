# Contributing to AgentBoard

AgentBoard is a project-scoped Product Reset control plane. The MVP helps a
business user turn an ambiguous Jira ticket into a reviewed Jira patch using
read-through context from Confluence and one or more verified GitHub
repositories. The Jira ticket is the only approved artifact.

## Local checks

```sh
corepack enable
pnpm install
pnpm check
pnpm build
pnpm build:web
```

Database integration tests require a PostgreSQL database whose name contains
`test`; they self-skip otherwise:

```sh
DATABASE_URL=postgres://agentboard:agentboard@localhost:5433/agentboard_test \
  AGENTBOARD_CREDENTIALS_KEY=000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f \
  pnpm test:integration
```

Provider smoke tests additionally self-skip until their provider credentials
are present. Never use production credentials in a test database or commit
them to the repository.

## Architecture boundaries

- Put public request and response shapes in `@agentboard/contracts` first.
- Keep `@agentboard/api-client` as the typed transport used by `packages/web`.
- Keep Fastify handlers focused on authentication, parsing, presentation, and
  delegation to core application services.
- Keep Jira, Confluence, and GitHub adapters independent of PostgreSQL, core
  persistence, and Fastify. Provider bodies and repository source remain
  read-through context; they are not stored as AgentBoard artifacts.
- Keep the browser token in `sessionStorage`. The dedicated `/ui` workspace is
  the place for questions and approval, rather than provider comments.
- The runner is installed and operated by the customer. It owns local agent
  commands, repository paths, source checkout access, and model credentials.
  The control plane receives structured questions, proposals, leases, and
  results only.
- Run the Product Reset outbox worker as a dedicated process. It is responsible
  for retryable Jira workspace links and approved Jira updates.
- Preserve project isolation, expected Jira revisions, idempotency keys, and
  the rule that only an approved Jira patch is published.

## Pull request checklist

- `pnpm check`, `pnpm build`, and `pnpm build:web` pass.
- Relevant database tests ran against a database named with `test`, or the
  skipped status is called out explicitly.
- Contract changes include server, API client, UI, runner, adapter, and test
  updates for every real consumer.
- New external effects use the existing Product Reset outbox boundary.
- No secrets, provider document bodies, source code, customer paths, local
  runner tokens, generated files, or private environment files are committed.
- Durable architecture decisions belong in `.agents/decisions.md`.
