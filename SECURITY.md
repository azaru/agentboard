# Security

AgentBoard is an early-stage, self-hosted control plane. The Product Reset MVP
is designed around project isolation, customer-owned execution, and a narrow
provider boundary. It is not a claim of production hardening for every
deployment.

## Current security posture

- API keys are stored as hashes and checked against role and project scope.
- Integration credentials are encrypted with
  `AGENTBOARD_CREDENTIALS_KEY`; use a unique 32-byte value outside examples.
- The browser admin token is kept in `sessionStorage` for the current browser
  session. It is not read from a URL or persisted in browser storage across
  sessions.
- Jira, Confluence, and GitHub access is mediated by provider adapters. Jira
  writes are limited to the approved patch and workspace link handled by the
  dedicated outbox worker.
- The customer-owned runner keeps model credentials, Git credentials, local
  repository paths, and source content on the customer host. Those values must
  not be sent to or stored in the control plane.
- Confluence bodies and repository source are read-through context. The Jira
  ticket is the only approved artifact retained outside the provider.

## Deployment responsibilities

- Set `AGENTBOARD_CREDENTIALS_KEY` to a private 32-byte secret and rotate it
  through the deployment's secret-management process.
- Set `AGENTBOARD_PUBLIC_URL` to the public origin used in workspace links.
- Run the HTTP server and the Product Reset outbox worker as separate managed
  processes with least-privilege database access.
- Pair each customer runner with a short-lived one-time code. Keep the
  exchanged runner token on the customer host and out of tickets, URLs, logs,
  and source control.
- Use a database whose network access is restricted to the control-plane
  services; never expose PostgreSQL directly to provider systems or runners.

## Reporting

Do not open public issues containing active credentials, exploit payloads,
customer data, provider document content, source code, or runner-local paths.
Report security concerns privately to the repository owner with:

- affected route or package;
- reproduction steps with secrets removed;
- expected impact; and
- relevant logs with tokens and provider data redacted.
