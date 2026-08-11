# Gherkin catalog

Inventario completo de las 42 tarjetas Product Reset. `Status` es el estado
principal de la tarjeta; `Phase` es independiente; `Scope` identifica la
superficie de comportamiento. Los tags de Rule/Scenario pueden calificar una
frontera observada o futura sin cambiar el status principal.

| ID | Title | Status | Phase | Scope | Path |
| --- | --- | --- | --- | --- | --- |
| CP-001 | admin session and same-origin bearer access | @implemented | @mvp | auth/session web | [CP-001-admin-session.feature](control-plane/CP-001-admin-session.feature) |
| CP-002 | navigation and project administration boundary | @implemented | @mvp | navigation/project boundary | [CP-002-navigation-project-boundary.feature](control-plane/CP-002-navigation-project-boundary.feature) |
| CP-003 | Jira, Confluence and GitHub integration setup | @implemented | @mvp | provider setup/credentials | [CP-003-provider-integrations.feature](control-plane/CP-003-provider-integrations.feature) |
| CP-004 | GitHub repository mappings and runner pairing onboarding | @implemented | @mvp | repositories/runner onboarding | [CP-004-repositories-runner.feature](control-plane/CP-004-repositories-runner.feature) |
| CP-005 | CollaborativeEdit list, workspace and Jira approval | @implemented | @mvp | CollaborativeEdit workspace | [CP-005-collaborative-edit-workspace.feature](control-plane/CP-005-collaborative-edit-workspace.feature) |
| CP-006 | loading, empty, error and strict typed-client behavior | @implemented | @mvp | loading/errors/typed client | [CP-006-loading-errors-typed-client.feature](control-plane/CP-006-loading-errors-typed-client.feature) |
| CP-007 | HTTP API surface and boundary contracts | @implemented | @mvp | HTTP/API routes | [CP-007-http-api-surface.feature](control-plane/CP-007-http-api-surface.feature) |
| CP-008 | static control-plane delivery and SPA fallback | @implemented | @mvp | static/UI delivery | [CP-008-static-control-plane-delivery.feature](control-plane/CP-008-static-control-plane-delivery.feature) |
| CP-009 | legacy and unmounted control-plane surfaces | @implemented | @mvp | legacy/unmounted route boundary | [CP-009-legacy-and-unmounted-surfaces.feature](control-plane/CP-009-legacy-and-unmounted-surfaces.feature) |
| DM-001 | auth-and-project-scope | @implemented | @mvp | auth/roles/project scope | [DM-001-auth-and-project-scope.feature](domain/DM-001-auth-and-project-scope.feature) |
| DM-002 | project-and-integration-policy | @implemented | @mvp | projects/integrations/credentials | [DM-002-project-and-integration-policy.feature](domain/DM-002-project-and-integration-policy.feature) |
| DM-003 | collaborative-edit-lifecycle | @implemented | @mvp | CollaborativeEdit lifecycle | [DM-003-collaborative-edit-lifecycle.feature](domain/DM-003-collaborative-edit-lifecycle.feature) |
| DM-004 | human-agent-conversation | @implemented | @mvp | questions/answers/conversation | [DM-004-human-agent-conversation.feature](domain/DM-004-human-agent-conversation.feature) |
| DM-005 | proposal-approval | @implemented | @mvp | proposal/approval/concurrency | [DM-005-proposal-approval.feature](domain/DM-005-proposal-approval.feature) |
| DM-006 | jira-publication-outbox | @implemented | @mvp | Jira publication/outbox | [DM-006-jira-publication-outbox.feature](domain/DM-006-jira-publication-outbox.feature) |
| DM-007 | durable-jobs | @implemented | @mvp | durable jobs/leases/fencing | [DM-007-durable-jobs.feature](domain/DM-007-durable-jobs.feature) |
| DM-008 | execution-lifecycle | @implemented | @phase_2 | Execution backend | [DM-008-execution-lifecycle.feature](domain/DM-008-execution-lifecycle.feature) |
| DM-009 | read-models-and-contracts | @implemented | @mvp | read models/contracts/errors | [DM-009-read-models-and-contracts.feature](domain/DM-009-read-models-and-contracts.feature) |
| DM-010 | api-keys-and-development-auth | @implemented | @mvp | API keys/token bootstrap | [DM-010-api-keys-and-development-auth.feature](domain/DM-010-api-keys-and-development-auth.feature) |
| DM-011 | migrations-and-database-safety | @implemented | @mvp | migrations/SQL safety/test DB | [DM-011-migrations-and-database-safety.feature](domain/DM-011-migrations-and-database-safety.feature) |
| DM-012 | persistence-seams-and-invariants | @implemented | @mvp | UoW/raw PG/invariants | [DM-012-persistence-seams-and-invariants.feature](domain/DM-012-persistence-seams-and-invariants.feature) |
| DM-013 | outbox-worker-runtime | @implemented | @phase_2 | standalone outbox worker | [DM-013-outbox-worker-runtime.feature](domain/DM-013-outbox-worker-runtime.feature) |
| DM-014 | contract-and-sql-boundaries | @implemented | @mvp | contract/SQL boundaries | [DM-014-contract-and-sql-boundaries.feature](domain/DM-014-contract-and-sql-boundaries.feature) |
| RT-001 | runner-pairing-and-config | @implemented | @mvp | pairing/config/scope | [RT-001-runner-pairing-and-config.feature](runtime/RT-001-runner-pairing-and-config.feature) |
| RT-002 | local-repository-context | @implemented | @mvp | local repository context | [RT-002-local-repository-context.feature](runtime/RT-002-local-repository-context.feature) |
| RT-003 | agent-process-and-leases | @implemented | @mvp | process/leases/typed results | [RT-003-agent-process-and-leases.feature](runtime/RT-003-agent-process-and-leases.feature) |
| RT-004 | jira-provider | @implemented | @mvp | Jira provider/outbox boundary | [RT-004-jira-provider.feature](runtime/RT-004-jira-provider.feature) |
| RT-005 | confluence-provider | @implemented | @mvp | Confluence read-through | [RT-005-confluence-provider.feature](runtime/RT-005-confluence-provider.feature) |
| RT-006 | github-provider | @implemented | @mvp | GitHub identity boundary | [RT-006-github-provider.feature](runtime/RT-006-github-provider.feature) |
| RT-007 | privacy-and-credentials | @implemented | @mvp | privacy/credentials boundary | [RT-007-privacy-and-credentials.feature](runtime/RT-007-privacy-and-credentials.feature) |
| RT-008 | runner-cli-and-daemon | @implemented | @mvp | runner CLI/daemon | [RT-008-runner-cli-and-daemon.feature](runtime/RT-008-runner-cli-and-daemon.feature) |
| RT-009 | adapter-kit-boundaries | @implemented | @mvp | adapter-kit/provider helpers | [RT-009-adapter-kit-boundaries.feature](runtime/RT-009-adapter-kit-boundaries.feature) |
| RT-010 | operational-entrypoints | @implemented | @mvp | operational process entrypoints | [RT-010-operational-entrypoints.feature](runtime/RT-010-operational-entrypoints.feature) |
| GAP-001 | execution-ui | @gap | @phase_2 | Execution UI/results | [GAP-001-execution-ui.feature](gaps/GAP-001-execution-ui.feature) |
| GAP-002 | collaborative-operations | @gap | @phase_2 | reject/cancel/public retry | [GAP-002-collaborative-operations.feature](gaps/GAP-002-collaborative-operations.feature) |
| GAP-003 | authorization-hardening | @gap | @phase_2 | core auth/org policy | [GAP-003-authorization-hardening.feature](gaps/GAP-003-authorization-hardening.feature) |
| GAP-004 | execution-hardening | @gap | @phase_2 | Execution verification/provenance/results | [GAP-004-execution-hardening.feature](gaps/GAP-004-execution-hardening.feature) |
| GAP-005 | provider-runtime-hardening | @gap | @phase_2 | provider/runner hardening | [GAP-005-provider-runtime-hardening.feature](gaps/GAP-005-provider-runtime-hardening.feature) |
| GAP-006 | persistence-invariant-hardening | @gap | @phase_2 | raw PG/UoW invariant parity | [GAP-006-persistence-invariant-hardening.feature](gaps/GAP-006-persistence-invariant-hardening.feature) |
| GAP-007 | jira-data-safety | @gap | @phase_2 | Jira no-op/URL/redaction safety | [GAP-007-jira-data-safety.feature](gaps/GAP-007-jira-data-safety.feature) |
| GAP-008 | runtime-operability | @gap | @phase_2 | timeout/backoff/shutdown/telemetry | [GAP-008-runtime-operability.feature](gaps/GAP-008-runtime-operability.feature) |
| GAP-009 | configuration-and-schema-safety | @gap | @phase_2 | config/schema safety parity | [GAP-009-configuration-and-schema-safety.feature](gaps/GAP-009-configuration-and-schema-safety.feature) |

La cardinalidad por ámbito es CP 9, DM 14, RT 10 y GAP 9. Cada enlace apunta a
un archivo existente bajo este directorio.
