# Gherkin catalog

Inventario completo de las 27 tarjetas Product Reset. `Status` describe el
estado principal; `Phase` es independiente y `Scope` identifica el ámbito de
consumidores y policy. Los gaps parciales de una tarjeta implementada están
etiquetados en su `Rule`/`Scenario`, no promovidos automáticamente al status de
toda la tarjeta.

| ID | Status | Phase | Scope | Path |
| --- | --- | --- | --- | --- |
| CP-001 | `@implemented` | `@mvp` | auth/session web | [control-plane/CP-001-admin-session.feature](control-plane/CP-001-admin-session.feature) |
| CP-002 | `@implemented` | `@mvp` | navigation/project boundary | [control-plane/CP-002-navigation-project-boundary.feature](control-plane/CP-002-navigation-project-boundary.feature) |
| CP-003 | `@implemented` | `@mvp` | provider setup/credentials | [control-plane/CP-003-provider-integrations.feature](control-plane/CP-003-provider-integrations.feature) |
| CP-004 | `@implemented` | `@mvp` | repositories/runner onboarding | [control-plane/CP-004-repositories-runner.feature](control-plane/CP-004-repositories-runner.feature) |
| CP-005 | `@implemented` | `@mvp` | CollaborativeEdit workspace | [control-plane/CP-005-collaborative-edit-workspace.feature](control-plane/CP-005-collaborative-edit-workspace.feature) |
| CP-006 | `@implemented` | `@mvp` | loading/errors/typed client | [control-plane/CP-006-loading-errors-typed-client.feature](control-plane/CP-006-loading-errors-typed-client.feature) |
| DM-001 | `@implemented` | `@mvp` | auth/roles/project scope | [domain/DM-001-auth-and-project-scope.feature](domain/DM-001-auth-and-project-scope.feature) |
| DM-002 | `@implemented` | `@mvp` | projects/integrations/credentials | [domain/DM-002-project-and-integration-policy.feature](domain/DM-002-project-and-integration-policy.feature) |
| DM-003 | `@implemented` | `@mvp` | CollaborativeEdit lifecycle | [domain/DM-003-collaborative-edit-lifecycle.feature](domain/DM-003-collaborative-edit-lifecycle.feature) |
| DM-004 | `@implemented` | `@mvp` | questions/answers/conversation | [domain/DM-004-human-agent-conversation.feature](domain/DM-004-human-agent-conversation.feature) |
| DM-005 | `@implemented` | `@mvp` | proposal/approval/concurrency | [domain/DM-005-proposal-approval.feature](domain/DM-005-proposal-approval.feature) |
| DM-006 | `@implemented` | `@mvp` | Jira publication/outbox | [domain/DM-006-jira-publication-outbox.feature](domain/DM-006-jira-publication-outbox.feature) |
| DM-007 | `@implemented` | `@mvp` | durable jobs/leases/fencing | [domain/DM-007-durable-jobs.feature](domain/DM-007-durable-jobs.feature) |
| DM-008 | `@implemented` | `@phase_2` | Execution backend | [domain/DM-008-execution-lifecycle.feature](domain/DM-008-execution-lifecycle.feature) |
| DM-009 | `@implemented` | `@mvp` | read models/contracts/errors | [domain/DM-009-read-models-and-contracts.feature](domain/DM-009-read-models-and-contracts.feature) |
| RT-001 | `@implemented` | `@mvp` | pairing/config/scope | [runtime/RT-001-runner-pairing-and-config.feature](runtime/RT-001-runner-pairing-and-config.feature) |
| RT-002 | `@implemented` | `@mvp` | local repository context | [runtime/RT-002-local-repository-context.feature](runtime/RT-002-local-repository-context.feature) |
| RT-003 | `@implemented` | `@mvp` | process/leases/typed results | [runtime/RT-003-agent-process-and-leases.feature](runtime/RT-003-agent-process-and-leases.feature) |
| RT-004 | `@implemented` | `@mvp` | Jira provider/outbox boundary | [runtime/RT-004-jira-provider.feature](runtime/RT-004-jira-provider.feature) |
| RT-005 | `@implemented` | `@mvp` | Confluence read-through | [runtime/RT-005-confluence-provider.feature](runtime/RT-005-confluence-provider.feature) |
| RT-006 | `@implemented` | `@mvp` | GitHub identity boundary | [runtime/RT-006-github-provider.feature](runtime/RT-006-github-provider.feature) |
| RT-007 | `@implemented` | `@mvp` | privacy/credentials boundary | [runtime/RT-007-privacy-and-credentials.feature](runtime/RT-007-privacy-and-credentials.feature) |
| GAP-001 | `@gap` | `@phase_2` | Execution UI/read model | [gaps/GAP-001-execution-ui.feature](gaps/GAP-001-execution-ui.feature) |
| GAP-002 | `@gap` | `@phase_2` | reject/cancel/public retry | [gaps/GAP-002-collaborative-operations.feature](gaps/GAP-002-collaborative-operations.feature) |
| GAP-003 | `@gap` | `@phase_2` | core authorization hardening | [gaps/GAP-003-authorization-hardening.feature](gaps/GAP-003-authorization-hardening.feature) |
| GAP-004 | `@gap` | `@phase_2` | Execution approval/verification/results | [gaps/GAP-004-execution-hardening.feature](gaps/GAP-004-execution-hardening.feature) |
| GAP-005 | `@gap` | `@phase_2` | provider/runner runtime hardening | [gaps/GAP-005-provider-runtime-hardening.feature](gaps/GAP-005-provider-runtime-hardening.feature) |

All cards use one `Feature`, at least one `Background`, `Rule` and `Scenario`,
and every scenario has explicit `Given/When/Then`. Evidence paths are checked
against the current repository before delivery.
