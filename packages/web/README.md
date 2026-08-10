# AgentBoard web control plane

This package is the typed React/Vite client for the product-reset control plane.
It deliberately talks only to the same-origin `/v1` API through
`@agentboard/api-client`; it does not fetch provider APIs directly.

## Routes

- `/ui` and `/ui/projects`: project selector
- `/ui/projects/:projectId/collaborative-edits`: collaborative-edit list and session starter
- `/ui/projects/:projectId/collaborative-edits/:sessionId`: canonical workspace URL
- `/ui/projects/:projectId/setup`: runner pairing, verified repository mappings and integration status

The admin token is kept in `sessionStorage` for the current browser session. It is
never read from a URL or `localStorage`. Provider setup uses ephemeral provider-specific
password fields. On submit, the form sends the credentials in the same-origin API
request; the server encrypts them at rest with `AGENTBOARD_CREDENTIALS_KEY`. The UI
clears secret fields after submission, never puts provider credentials in a URL or
browser storage, and never receives or renders them back. No external vault or
credentials-reference resolver is assumed. GitHub connections store account/token
access; repository identities are registered separately as metadata-only mappings.

The workspace renders Jira and evidence as read-through data. It keeps no approved
artifact copy and never sends Confluence bodies, source code or runner-local paths to
the browser.

Build and test from the workspace root after dependencies are installed:

```sh
pnpm --filter @agentboard/web build
pnpm --filter @agentboard/web test
```
