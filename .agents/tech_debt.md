# AgentBoard Tech Debt

Fecha: 2026-06-26

Deuda tecnica identificada y aun no resuelta. Cada entrada apunta al codigo
concreto y al riesgo de producto.

**Las entradas estan ordenadas por prioridad de implementacion** (P0 primero). El
numero de entrada == numero de plan en `.agents/tech_debt_tasks/NNN-*.md`. La
banda Pn y las dependencias estan en cada titulo y en `## Bandas de prioridad`.

## Bandas de prioridad

```text
P2  Loop de clarify correcto (sin deuda activa)

P3  Estructura de spec (incremental, project-scoped)
    (sin deuda activa)

P4  Profundidad multi-repo (diferir hasta demanda real)
    006b particion/bundle de contexto (beneficio incierto)
    005b replyToken HTML              (fragil)
```

Aristas duras (no romper sin actualizar este grafo):
`004 <- 001` · `012 <- 009` · `011 <- 007, 009` · `008 -> proyeccion de events`.

No tocar todavia: 008 con tablas, 006b, indexador completo/search multi-repo,
005b replyToken. Nada de plumbing/outbox nuevo (freeze #31).

## Resueltas

- ~~Identidad de transicion confiable (C1)~~ - resuelto. `move` ignora `actor` del
  body y audita `getAuth(req).name`; el API client dejo de enviar actor en
  `/tasks/:key/move`. Las rutas HTTP de claim/release/done separan actor
  autenticado de `worker` operativo para que el event log no dependa de strings del
  body. Ver `packages/server/src/http/routes/projectTasks.ts`,
  `packages/server/src/http/routes/taskRouteOperations.ts` y
  `packages/core/src/tasks.ts`.
- ~~Clarify read-only / artifact-only~~ - resuelto. `WorkflowConfig` soporta
  `mutationPolicy` (`code`, `artifacts_only`, `readonly`), el workflow `clarify`
  usa `artifacts_only` por defecto y el runner valida el diff con `git status`
  antes del finish. En `artifacts_only`/`readonly` no llama `commitAndPushBranch`,
  no pushea y no reporta `head`; cambios de codigo fuera de `.agentboard/*`
  permitido fallan el run con error explicito. Ver `packages/runner/src/config.ts`,
  `packages/runner/src/run.ts` y `packages/runner/src/worktree.ts`.
- ~~Modelo de confianza del verify (C2/G2)~~ - resuelto. Decision #44 fija la
  postura: baseline `self_reported` por identidad de runner y modo enterprise
  `attested` con HMAC-SHA256. El runner/CLI firman verify cuando
  `verificationAttestation` esta configurado; el server valida contra
  `AGENTBOARD_VERIFY_ATTESTATION_KEYS` antes de marcar `payload.trust='attested'`.
  `policy_gates.verify_trust: attested` bloquea verificaciones verdes
  self-reported. Ver `packages/runner/src/attestation.ts`,
  `packages/server/src/http/verificationAttestation.ts`,
  `packages/core/src/policyGates.ts` y `.agents/decisions.md`.
- ~~Enforcement real de `exit.requires: human_approve`~~ - resuelto.
  `doMoveTask` y `completeProjectTask` evaluan `exit.requires` antes del `UPDATE`
  transaccional. `human_approve` usa principal autenticado (`name`, `role`) y
  bloquea adapters/identidades automatizadas; checklist se proyecta desde eventos
  `checklist.item_checked` y exige todos los items requeridos. Las rutas HTTP
  pasan el principal real y exponen `POST /v1/projects/:id/tasks/:key/checklist/items`;
  CLI y api-client tienen wrapper. Ver `packages/core/src/tasks.ts`,
  `packages/server/src/http/routes/projectTasks.ts` y
  `packages/cli/src/commands/checklist.ts`.
- ~~Correlacion de comentarios que reanudan clarify (005a)~~ - resuelto.
  `onCommentAdded` fue reemplazado por `maybeResumeClarificationFromComment`:
  core solo reanuda desde comentarios humanos/no-echo cuando el ultimo run esta
  `waiting_on_human`. El resume queda deduplicado por task + run esperado
  (`${task.id}:${waitingRun.id}:${workflow}:resume`) y no crea un segundo run si
  ya existe uno `pending`/`running` con `workflow_config.resume_from`. `run.created`
  incluye evidencia de correlacion (`commentEventId`, `commentExternalId`,
  `commentAuthor`, `correlation`). 005b (`replyToken`) sigue diferido por fragil.
  Ver `packages/core/src/policy.ts`, `packages/core/src/comments.ts` y
  `packages/core/src/policy.test.ts`.
- ~~Clarify resume con contexto estable y cacheable (006a)~~ - resuelto.
  El runner escribe `context.md` con docs/evidence estables antes de conversacion,
  runs previos y metadata volatil; tambien guarda la metadata volatil en
  `.agentboard/run.json`. Core calcula `stableContextHash` sin comentarios ni
  `resume_from`; un run de resume reutiliza la evidencia/documentacion del snapshot
  anterior cuando el hash coincide y crea snapshot propio con `reusedFromRunId`.
  Si el hash cambia o falta snapshot previo, emite `context.resume_cache_invalidated`
  y vuelve a gather/select. 006b (bundle/particion stable/thread/delta) sigue
  diferido. Ver `packages/core/src/application/runUseCases.ts`,
  `packages/core/src/runContextStableHash.ts` y `packages/runner/src/run.ts`.
- ~~Metadata persistente para routing por tarea~~ - resuelto.
  `tasks.metadata jsonb not null default '{}'` existe por migracion 022 y `Task`
  expone `metadata`. Core valida una superficie estrecha (`runnerRepo`, `repo`,
  `repository`, `taskType`, `components`), rechaza objetos arbitrarios/no validos
  y permite create/update con evento `task.metadata_updated`. HTTP expone metadata
  en DTOs project-scoped, permite create con metadata para no-adapters y anade
  `PATCH /v1/projects/:id/tasks/:key/metadata` para admin/worker. El api-client
  tiene wrappers typed para create/update, y el work item entrega `task.metadata`
  al runner, haciendo alcanzable la prioridad `task_metadata` de `selectRunnerRepo`.
  Ver `packages/core/migrations/022_task_metadata.sql`,
  `packages/core/src/tasks.ts`, `packages/server/src/http/routes/projectTasks.ts`
  y `packages/api-client/src/client.ts`.
- ~~Threads de clarificacion como PROYECCION~~ - resuelto.
  `finishRunWorkItem` emite `clarification.question_opened` al terminar en
  `waiting_on_human`, y `maybeResumeClarificationFromComment` emite
  `clarification.question_answered` al correlacionar una respuesta humana. La
  proyeccion `getClarificationThreadProjection` lee solo el event log y la API
  project-scoped expone `GET /v1/projects/:id/tasks/:key/clarification` y
  `POST /v1/projects/:id/tasks/:key/clarification/:threadId/answer`; la UI de
  tareas muestra la pregunta pendiente desde esa proyeccion. Ver
  `packages/core/src/application/clarificationThreads.ts`,
  `packages/core/src/application/runUseCases.ts`,
  `packages/core/src/policy.ts`, `packages/server/src/http/routes/projectTasks.ts`
  y `packages/server/public/app.js`.
- ~~Contrato tecnico de alcance (technical-scope.json)~~ - resuelto.
  `clarify-technical` exige `technical-scope.json` junto a `tech-spec.md` y
  `acceptance.json`; core valida schemaVersion 1, repos/componentes, cobertura de
  verificationPlan por repo y referencias a ids de acceptance. El runner consume
  el contrato para seleccionar repo con razon `technical_scope` cuando no hay
  metadata/config/mapping mas fuerte, lo expone en `context.md`, `.agentboard/run.json`
  y variables `AGENTBOARD_TECHNICAL_SCOPE_*`, y `scopeGuard` puede avisar o fallar
  cambios fuera de alcance/no-go zones. La UI de tareas muestra repos/componentes
  desde el artifact. Ver decision #45, `packages/core/src/technicalScope.ts`,
  `packages/core/src/application/workflowActionEngine.ts`,
  `packages/runner/src/technicalScope.ts`, `packages/runner/src/run.ts`,
  `templates/software-team.yaml` y `packages/server/public/app.js`.
- ~~SLA, owner y escalacion de `waiting_on_human`~~ - resuelto.
  `clarify_sla` queda validado en el DSL y el template `software-team` lo declara
  en los estados de business/technical clarify con `required_role` como owner
  esperado. `clarification.question_opened` guarda `requiredRole`; el dashboard
  proyecta preguntas abiertas con antiguedad/status/owner, y metricas/adoption
  exponen `waitingOnHuman` p50/p95/open count. El barrido corre en el
  outbox-worker/scheduler existente antes de comment mirror, emite
  `clarification.sla_breached` por `openedRunId`, crea comentario `system`
  idempotente y reusa `comment_mirror_jobs`. Ver decision #46,
  `packages/core/src/application/clarificationSla.ts`,
  `packages/core/src/application/projectDashboard.ts`,
  `packages/core/src/application/projectMetrics.ts`,
  `packages/server/src/outboxScheduler.ts` y `packages/server/public/app.js`.
- ~~Acceptance y verify repo-scoped~~ - resuelto.
  `acceptance.json` v2 permite `repo`, `cwd` y `scope` por criterio, manteniendo
  compatibilidad con v1. Runner y CLI usan el parser canonico, validan repo/cwd,
  ejecutan criterios del repo seleccionado en cwd relativo validado y reportan
  `checks[].repo/cwd/command/scope`; criterios de repos configurados pero no
  seleccionados fallan explicitamente y bloquean el verify, porque 012 solo
  prepara contexto read-only multi-repo y no worktrees mutables extra. Ver
  decision #47, `packages/core/src/acceptance.ts`,
  `packages/runner/src/verify.ts`, `packages/cli/src/commands/verify.ts` y
  `packages/api-client/src/dto.ts`.
- ~~Contexto multi-repo read-only para clarify~~ - resuelto.
  `repo_context` vive en `workflow_config` y el runner inspecciona solo repos
  declarados en `runner.yaml`, renderizando arbol/root files acotados en
  `.agentboard/context.md`. El output guarda hashes por repo y
  `repo_context_hash`/`repoContextHash` combinado para auditoria/cache sin mover
  credenciales ni paths persistentes al server. Ver decision #48,
  `packages/runner/src/repoContext.ts`, `packages/runner/src/run.ts`,
  `templates/software-team.yaml` y `packages/cli/src/commands/init.ts`.
- ~~Normalizers puros por evento en Jira/GitHub~~ - resuelto.
  Los adapters conservan auth, delivery dedupe, transacciones y side effects en
  `index.ts`, pero extraen interpretacion de payloads a normalizers puros por
  provider. Jira normaliza ADF/texto, issue snapshots, status changes y comments;
  GitHub PRs normaliza estados de PR, agent branches y comments. Ver decision #49,
  `packages/adapter-jira/src/normalizers.ts` y
  `packages/adapter-github-prs/src/normalizers.ts`.
- ~~El outbox tiene dead-letters invisibles~~ - resuelto. Los tres outboxes
  comparten `MAX_OUTBOX_ATTEMPTS` (`core/src/outboxIssues.ts`); los dead-letters se
  exponen via `GET /v1/projects/:id/outbox-issues` y se reintentan con
  `POST .../outbox-issues/:jobId/retry`, con surface en la pestana Memory de la UI.
  Ademas las claim queries reclaman jobs `running` huerfanos tras
  `OUTBOX_STALE_RUNNING_INTERVAL`. Ver decision #29.
- ~~Historia de despliegue del outbox-worker sin decidir~~ - resuelto. En produccion
  el `outbox-worker` es obligatorio (`AGENTBOARD_OUTBOX_POLL_MS=0` en el server,
  proceso dedicado `pnpm outbox-worker`); el server loguea su modo y advierte cuando
  el scheduler embebido esta apagado. Documentado en `README.md` y decision #30.
