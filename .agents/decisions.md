# AgentBoard Decision Log

Fecha: 2026-06-23

Este archivo local guarda decisiones vigentes para no reabrirlas.

## Decisiones Firmes

1. `Project` es el limite canonico de producto.
   Seguridad, integraciones, ejecucion, perfiles de agente, contexto, documentacion y tareas cuelgan de project.

2. `Board` no es contrato publico.
   No hay usuarios externos ni despliegues con un contrato board-first anterior. No se depreca board-first: se corta del contrato.

3. No existe modo CLI board-first.
   El CLI operativo exige `--project` o `AGENTBOARD_PROJECT`. No hay `--board`, `AGENTBOARD_BOARD`, modo board-first ni rutas alternativas.

4. La API publica de tareas es project-scoped.
   Las rutas validas son `/v1/projects/:id/tasks...`. No montar `/v1/boards...`, `/v1/tasks?board=...`, `/v1/tasks/:key...` ni `/v1/queues/:state/next` como contrato publico.

5. `api-client` es dueno del contrato operativo.
   CLI y runner consumen `packages/api-client`. El cliente tipado solo expone operaciones project-scoped para tareas; no debe reintroducir endpoints board-scoped.

6. Runner exige `task.projectId`.
   Un run sin `task.projectId` es un dato incompleto y debe fallar de forma explicita. No hay claim/release generico por key.

7. Los DTOs publicos no exponen `board`.
   Respuestas project-scoped y work-items usan `projectId`/project identity. `boardId` no es identidad de producto.

8. Postgres sigue siendo la fuente de verdad y la cola inicial.
   No introducir Redis, Kafka ni otro broker mientras `FOR UPDATE SKIP LOCKED`, outbox tables y jobs retryable cubran el volumen.

9. La creacion de runs tiene una sola puerta.
   Todo run pendiente debe pasar por `createPendingRun`; no se aceptan inserts directos a `runs` fuera de ese camino.

10. El servidor HTTP no contiene producto.
    Fastify autentica, parsea, serializa y hace wiring. Las reglas transaccionales viven en `core/src/application` o servicios equivalentes, no en route handlers.

11. Los adapters no son duenos del dominio.
    Adapters traducen payloads externos, verifican firmas cuando aplica y llaman capabilities/runtimes. No deben consultar tablas core ni mutar tasks/comments/runs/documentation directamente.

12. Los adapter ports deben ser DB-free.
    Capabilities como comment mirror, artifact publish, context gather, sync y webhooks consumen runtimes/ports, no conexiones `db`.

13. Webhooks separan transporte de aplicacion.
    `WebhookCapability` expone `method`, `path` y `handle` sobre request/response neutrales. El server monta rutas y construye `WebhookRuntime`; adapters no registran Fastify.

14. Publicar artifacts y espejar comentarios usa outbox.
    Efectos externos que pueden fallar despues del commit se encolan y se procesan con jobs retryable.

15. Outbox tiene entrypoint de worker dedicado.
    `pnpm outbox-worker` ejecuta publish/comment mirror fuera del proceso HTTP usando `AGENTBOARD_OUTBOX_POLL_MS`. El scheduler interno del server queda para desarrollo o despliegues simples.

16. Los adapters separan cliente provider de capability orchestration.
    Jira, GitHub PRs y Confluence concentran `fetch`, auth headers, paginacion y formas HTTP externas en `src/client.ts`. `src/index.ts` declara capabilities, mapea payloads a comandos de AgentBoard y orquesta runtimes.

17. Gestionar proyectos, integraciones, perfiles, decisiones y documentacion es application layer.
    Las rutas HTTP conservan auth/parseo/presentacion y delegan los casos de uso a `core/src/application`.

18. `.agents/decisions.md` es memoria local viva.
    Si una decision cambia, se actualiza este archivo local. No conservar terminos que induzcan a mantener contratos inexistentes.

19. La superficie de contrato publico no nombra `board`.
    DTOs (`api-client`), respuestas HTTP (incluido `/v1/events`), flags de CLI y el cliente tipado no exponen `boardId`/`BoardSummary` ni identidad de board. Cualquier alcance project-scoped que el server necesite resolver (run -> project) se obtiene via funciones de `core` (`getRunProjectScope`); los helpers de auth y los route handlers no embeben SQL sobre tablas core.

20. Project es dueno de su workflow y su key allocation.
    `project_workflow (project_id, config, config_yaml, next_task_seq)` es el almacen canonico de la definicion de workflow y la secuencia de keys. `tasks` y `events` referencian `project_id` directamente. `boards` ya no existe: la migracion 013 elimino la tabla y las columnas `board_id`. Ningun codigo de producto referencia board.

21. El dominio es project-scoped end-to-end.
    `appendEvent` recibe `projectId`; `tasks.project_id`/`events.project_id` son la identidad; la unicidad de external work-items es `(project_id, external_provider, external_id)`. `getProjectWorkflow`/`applyProjectConfig` son las operaciones canonicas de workflow. Los context-sources del DSL usan `project.docs`/`project.decisions`; no hay aliases `board.*`.

22. Las task keys son locales al project.
    La unicidad de `tasks.key` es `(project_id, key)` y las nuevas keys se asignan desde `project_workflow.next_task_seq` como strings decimales cortos (`"1"`, `"2"`, ...). Las rutas y operaciones publicas usan siempre `{ projectId, taskKey }`; las keys antiguas con prefijo siguen siendo datos validos, pero no se generan nuevas keys con slug.

23. Ninguna API de task concreta opera solo con `taskKey`.
    Cualquier API publica o interna que lea, mueva, reclame, libere, complete, comente, adjunte contexto o cree runs para una task concreta usa scope de project (`ProjectTaskRef { projectId, taskKey }` o ruta `/v1/projects/:id/tasks/:key...`). `listRuns` y `listEvents` exigen `projectId` cuando filtran por `taskKey`.

24. Confluence Memory V2 usa jerarquia editorial explicita.
    La publicacion en Confluence no usa `publish.parentId` ni fallback generico. Cada proyecto configura padres explicitos en `publish.parents`: `operatingModel`, `businessDocs`, `runbooks`, `engineering` y `decisions`. ADR index y paginas ADR se publican bajo `publish.parents.decisions`; artifacts/specs tecnicos generados se publican bajo `publish.parents.engineering`. Si falta el parent requerido para una publicacion, se falla con `ValidationError`; no se publica en raiz ni en otro parent.

25. La capability `catalog` lista opciones seleccionables sin conocer keys.
    Complementa a `discover` (que valida/enriquece config ya conocida). `CatalogCapability.listCatalog({ resource, params, credentials })` devuelve `{ resource, options: [{ value, label, detail }] }`. Recursos vigentes: Jira `projects`; Confluence `spaces` y `pages` (parents). Igual que el resto de adapters (decision #16), el `fetch`/paginacion vive en `src/client.ts` y `src/index.ts` declara la capability y mapea payloads. La aplicacion entra por `listProjectIntegrationCatalog` (core) y la ruta `POST /v1/projects/:id/integrations/catalog` (permiso `projects:integrations:discover`). El `baseUrl` se normaliza con `normalizeAtlassianBaseUrl` antes de cualquier request.

26. Borrar un project cascada a todo lo que cuelga de el.
    `deleteProject` ejecuta `DELETE FROM projects` y la migracion `016` garantiza `on delete cascade` desde `projects` hacia `tasks` y desde `tasks` hacia `runs`/`context_docs`/`comments`, mas FK con cascade en `events.project_id`. La ruta `DELETE /v1/projects/:id` (permiso `projects:delete`, solo `admin`) es la unica puerta; la UI exige confirmacion explicita antes de invocarla.

27. El wizard de Setup es el unico onboarding guiado y no tiene API propia.
    El flujo `Project -> Integrations -> Connect -> Review -> Activate` reutiliza endpoints project-scoped existentes (`POST /v1/projects`, `/integrations/catalog`, `/integrations/discover`, `/integrations`, `/integrations/:id/sync`); no se crea ninguna ruta `onboarding`. Reglas de UX que el wizard debe preservar: el paso Connect se renderiza incrementalmente para no perder lo tecleado al alternar proveedores o navegar atras; discovery y activacion bloquean los botones mientras corren; la pantalla de Activate se muestra como resumen antes de saltar a Tasks/Memory; los pasos completados son navegables hacia atras salvo despues de activar.

28. El loop outbound separa git (runner) de la apertura del PR (adapter, via outbox).
    El runner es dueno de git: tras un run con `exitCode===0` commitea los cambios del worktree con un mensaje rico (el agente NO commitea) y pushea la rama de forma idempotente; un push fallido marca el run `failed` y no abre PR. La rama de trabajo y la base efectiva son configurables en `runner.yaml` (`git.branchTemplate`, default `agentboard/{taskKey}-{runId}`; `git.baseBranch`/`git.defaultBranch` opcional). Si `baseBranch` esta configurada, el runner hace `fetch` del remoto y corta el worktree desde `remote/baseBranch`; si no, conserva la deteccion local de default branch. La auth de push es del host (no hay secreto en el runner). El runner reporta `head { branch, sha, remoteUrl, baseBranch }` en `finishRun`. Abrir el PR es un efecto externo del adapter `github_prs` via outbox: `finishRunWorkItem` encola un `pr_open_job` (migracion `017`, unico por `(integration_id, head_branch)`) cuando el run reporta `head` y hay integracion `github_prs` activa cuyo repo casa con `head.remoteUrl`; el destino del PR usa el repo de la integracion y prefiere `head.baseBranch` como base del PR, con fallback a `baseBranch`/`defaultBranch` de la integracion y luego `main`. La capability `pullRequests` (`planPullRequest`/`openPr`) concentra el HTTP de GitHub (decision #16) y `openPr` es idempotente (HTTP 422 -> reusa el PR abierto). Abrir el PR dispara el webhook `pull_request opened` que mueve la task a `review` via `stateMap`; para no duplicar work-items cuando la task no es de `github_prs` (p.ej. Jira), el handler resuelve la task por la rama `agentboard/<taskKey>-<runId>` (`moveByKey`) en vez de por `external_id`. Los `pr_open_jobs` que agotan reintentos son dead-letters expuestos via `/outbox-issues` (decision #29). Verify gatea el push (epica 03): cuando un workflow declara `verifyCommand` en `runner.yaml`, el runner ejecuta verify en el worktree tras un agente con `exitCode===0` y solo commitea/pushea/reporta `head` si verify pasa; un verify fallido reporta un `RunVerificationResult` estructurado (via el campo `verification` de `finishRun`, persistido en `runs.output`) y **no** reporta `head`, asi que no se encola `pr_open_job` (gate headless del runner). El gate de dominio autoritativo y server-side —que cubre tambien el push atendido por webhook `pull_request opened`— es la epica 04.

29. Los dead-letters del outbox son visibles y reintentables.
    Los tres outboxes retryables (`comment_mirror_jobs`, `documentation_publish_jobs`, `pr_open_jobs`) comparten el mismo umbral `MAX_OUTBOX_ATTEMPTS` (en `core/src/outboxIssues.ts`), unica fuente de verdad para el corte de claim y para la definicion de dead-letter (`status='failed' AND attempts >= MAX_OUTBOX_ATTEMPTS`). `listProjectOutboxIssues`/`retryProjectOutboxIssue` (core) unifican los tres en un modelo `OutboxIssue` project-scoped; las rutas `GET /v1/projects/:id/outbox-issues` (`projects:outbox:list`) y `POST /v1/projects/:id/outbox-issues/:jobId/retry` (`projects:outbox:retry`, body `{ kind }`) son la unica puerta, espejo de `sync-issues` (decisiones #10/#17). El retry resetea `status='pending'`, `attempts=0`, `next_attempt_at=now()` y emite `outbox.issue_retried`; esta scopeado al project (un job ajeno no se toca). Las claim queries tambien reclaman jobs huerfanos en `status='running'` mas viejos que `OUTBOX_STALE_RUNNING_INTERVAL` (un worker que crashea entre claim y mark no deja el job atascado para siempre; el reclaim cuesta un intento, no el job), siempre dentro del mismo presupuesto `attempts < MAX_OUTBOX_ATTEMPTS`.

30. El `outbox-worker` es obligatorio en produccion.
    El scheduler interno del server (`AGENTBOARD_OUTBOX_POLL_MS > 0`, default `30000`) queda solo para desarrollo y despliegues simples de un proceso. En produccion se corre `pnpm outbox-worker` como proceso dedicado y se pone `AGENTBOARD_OUTBOX_POLL_MS=0` en el server para no duplicar trabajo. El server loguea su modo al arrancar y advierte fuerte cuando el scheduler embebido esta apagado: si nadie procesa el outbox, ningun efecto externo se entrega. Documentado en `README.md` (seccion "Outbox & Background Effects").

31. El plumbing commodity esta congelado y el contrato no promete capacidades inexistentes.
    Outbox (comment mirror, doc publish, PR open), sync de providers, webhook ingest y mirror son `good enough` para el MVP: no se invierte mas en pulirlos ni se anaden tipos de job hechos a mano sin una decision firme nueva en este archivo. Excepcion explicita: si Postgres deja de aguantar el volumen, el primer movimiento es adoptar una job lib **Postgres-native** (graphile-worker/pg-boss/River) que respeta la decision #8; introducir Temporal/Inngest/Redis/Kafka **revisaria** #8 y exige decision propia, no es un default. El ICP beachhead es **equipos en sectores regulados que no pueden mandar codigo a agentes cloud (Devin/Copilot) y necesitan self-hosted + BYO-agent + memoria de proyecto interna**; el control plane es SaaS y la ejecucion vive en el runner del cliente (topologia hibrida, `roadmap.md` §0b). Honestidad de capacidades: el `executorType: 'managed'` (ejecucion gestionada en cloud) **no existe** y se elimina del contrato (`AgentExecutorType`, validadores, CHECK de `agent_profiles`); el unico executor soportado es `remote_worker` (runner del cliente, pull-model). Reintroducir `managed` exige implementar la flota gestionada primero (KILL/defer en `roadmap.md` §5 #9).

32. `decision.check` bloqueante es governance opt-in al salir de estado.
    El modo por defecto sigue siendo `warn` para no romper workflows que usan decisiones como evidencia contextual. `mode: block` exige `areas` y se evalua en core durante la transicion (`moveProjectTask`) contra ADRs `accepted` con `area_keys`; si falta cobertura, no cambia `tasks.state` y se emite `decision.check_blocked` con `from`, `to` y `missingAreas`. El warning no bloqueante emite `decision.check_warning` con el mismo payload de transicion. El runner y los adapters no deciden esta politica.

33. El webhook de PR abierto respeta el verify verde del run antes de mover tareas de agente a review.
    Para branches `agentboard/<taskKey>-<runId>`, el adapter `github_prs` consulta el port `workItems.verificationGate` antes de llamar a `moveByKey` y pasa el prefijo de `runId` extraido de la rama. Core implementa el gate leyendo el ultimo evento `workflow.verify_passed`/`workflow.verify_failed` asociado al run cuyo UUID sin guiones empieza por ese prefijo; para el flujo atendido, `agentboard verify` reporta la rama actual y el evento guarda `payload.runIdPrefix` para que el mismo gate funcione aunque no exista un run headless. Sin evento verde para ese run/prefijo, o con fallo mas reciente, se emite `workflow.verify_blocked` y no cambia el estado interno. El adapter sigue DB-free; los runtimes de server/sync exponen el port.

34. La adopcion del CLI atendido se mide como proyeccion del event log.
    No hay tabla ni telemetria paralela para B1. Los clientes que reclaman trabajo marcan `task.claimed.payload.source`: `attended-cli` para CLI/skill, `daemon` para runner headless y ausencia como `unknown`. `GET /v1/projects/:id/adoption` proyecta esos eventos junto con verify atendidos y memoria acumulada (docs/ADRs), siempre project-scoped.

35. La indexacion semantica es la excepcion explicita al freeze de nuevos jobs manuales.
    La epica 08 requiere un cuarto efecto async y dispara la evaluacion job-lib-vs-outbox. Veredicto MVP: mantenerlo Postgres-native y estrecho con `memory_embedding_jobs` + `FOR UPDATE SKIP LOCKED`, sin Redis/Kafka ni vector store externo, porque el volumen esperado todavia no justifica graphile-worker/pg-boss/River. Las escrituras solo encolan; el provider BYO se llama fuera del hot path y un fallo del provider marca el job retryable sin borrar embeddings existentes, conservando fallback lexical/full-text. Esta excepcion no abre la puerta a mas outboxes genericos: si memoria semantica necesita prioridades, scheduled retries avanzados, observabilidad de workers o throughput alto, el siguiente paso es migrar este job a una job-lib Postgres-native antes de crear otro worker casero.

36. El contexto entregado se selecciona antes del snapshot y el presupuesto vive en el perfil.
    `selectContextEvidence` normaliza scores, deduplica y aplica `agent_profile_snapshot.modelConfig.contextBudgetTokens` antes de `createRunContextEvidenceSnapshot`; el runner renderiza `context.md` desde esa misma evidencia, asi que snapshot y contexto entregado no divergen. Los descartes no son silenciosos: se emite `context.evidence_discarded` con motivo (`duplicate` o `budget_exceeded`) y el snapshot guarda `metadata.contextSelection`.

37. La primera policy enterprise es explicita y se enforcea en core al cambiar estado.
    `policy_gates` no es un DSL generico: solo compone `require_green_verify`, `require_human_approval` y `target_states` (default `done_state`). `moveProjectTask` evalua la policy antes de mutar estado, lee el ultimo `workflow.verify_passed/failed` del event log y considera aprobacion humana al actor no automatizado de la transicion. Cada evaluacion activa emite `policy.allowed` o `policy.blocked` con razones/evidencia. AgentBoard no hace merge fisico ni sustituye el reviewer externo; gobierna el estado interno.

38. Multi-repo vive en el runner; el server solo recibe el `head.remoteUrl`.
    `runner.yaml` puede declarar `repos[]` con `path`, `worktrees`, `git` y selectors por workflow/task metadata. La auth de git sigue local al runner y cada run abre worktree desde el repo seleccionado; `AGENTBOARD_REPO_KEY/PATH/REASON`, `context.md` y `runs.output.selected_repo` documentan la decision. El server/adapters no reciben credenciales nuevas: el PR outbox sigue casando integraciones por `head.remoteUrl`.

39. Audit export es una proyeccion project-scoped del event log.
    No hay tabla de auditoria paralela ni job de export para el MVP. `exportProjectAuditEvents` proyecta `events` a `actor`, `action`, `target`, `result` y `payload`; `GET /v1/projects/:id/audit` queda protegido por `projects:audit:export` solo para `admin` y por `requireProjectAccess`. Workers/adapters siguen pudiendo operar sus rutas, pero no exportar auditoria.

40. La evidencia en PR es opt-in por politica de egress y usa el snapshot del run.
    El PR planner recibe `ContextEvidence[]` desde `run_context_evidence_snapshots`; los adapters siguen DB-free y no recomputan contexto. GitHub PRs no emite rationale por defecto (`off`). `links-only` permite citas/titulos/URLs sin contenido y `summary` emite resumen truncado; esto es una decision de residencia de datos, no solo de formato.

41. BYO-agent se resuelve por contrato shell y comandos locales del runner.
    Core solo almacena perfiles `remote_worker` y snapshots con `executorKey`; no conoce Claude, Codex, Cursor ni OpenHands como integraciones. `runner.yaml` puede declarar `agentExecutors.<executorKey>.command` y el runner usa ese comando para el mismo workflow cuando el perfil del run lo pide, manteniendo `workflows.<workflow>.command` como fallback. Los secretos, sesiones y provider flags viven en el host del cliente; AgentBoard solo entrega `AGENTBOARD_*`, `.agentboard/context.md`, artifacts y verify. Las recetas versionadas son ejemplos copiables, no plugins ni adapters core.

42. Routing y usage son proyecciones declarativas, no telemetria paralela.
    Los perfiles mantienen `capability` historico y anaden `capabilities[]` con vocabulario cerrado para routing. El workflow DSL solo permite `agent_profile_routing` por `task_type` con fallback; no hay rules engine ni scoring oculto. El usage (`tokens`, `cost`, `latencyMs`, `source`) viene del agente BYO en `usage` o `.agentboard/usage.json`, se normaliza en `run.output.usage` y se proyecta por `run.usage_reported` en metricas. AgentBoard no estima coste ni tokens; si hay moneda mixta, no agrega un total falso.

43. El dashboard es un agregado de control plane, no BI en el frontend.
    `/v1/projects/:id/dashboard` vive en application layer y entrega paneles ya preparados: metricas, conteos por estado, runs recientes, verify failures, outbox dead-letters y sync issues. La ruta es admin-only, project-scoped y reutiliza metricas/outbox/memory existentes. La UI estatica solo renderiza el agregado y se refresca via `/events/stream?project=...`; no calcula reglas de dominio ni consulta tablas indirectamente desde handlers.

44. Verify self-reported es baseline; verify atestado es el modo auditable enterprise.
    La topologia #28 se mantiene: git, agente y verify corren en el runner del cliente. Por defecto, `workflow.verify_passed/failed` se registra con `payload.trust='self_reported'`, `source` y `principal/reportedBy`; esto es suficiente para Team y deja claro el limite de auditoria. Para entornos regulados, el runner puede firmar el `RunVerificationResult` con HMAC-SHA256 (`verificationAttestation.keyId/secret` en `runner.yaml`) y el server solo marca `payload.trust='attested'` si valida la firma contra `AGENTBOARD_VERIFY_ATTESTATION_KEYS` (JSON `{ keyId: secret }`). Las policy gates pueden exigir `policy_gates.verify_trust: attested`; un verify verde self-reported no cuenta para esa policy. No hay re-ejecucion server-side ni traslado de secretos/git auth al control plane.

45. `technical-scope.json` es el contrato maquina de la salida tecnica de clarify.
    `tech-spec.md` sigue siendo la narrativa humana y `acceptance.json` sigue siendo el contrato de verificacion; `technical-scope.json` (`schemaVersion: 1`) declara repos afectados, componentes repo/path, owners/reviewers, riesgos, zonas no-go, plan de verificacion referenciando acceptance ids e implementationNotes. Core lo valida dentro de `artifact.validate` cuando el workflow lo requiere. El runner puede usarlo como selector declarativo de repo solo despues de metadata de tarea, workflow_config y mapping de workflow, y `scopeGuard` (`warn`/`fail`) compara cambios contra componentes/no-go zones sin convertirse en rules engine generico. La UI solo proyecta el alcance ya adjuntado; no calcula producto ni sustituye revision humana.

46. Las aclaraciones abiertas tienen SLA declarativo y se escalan via comment mirror.
    `clarify_sla` vive en el estado del workflow (`warn_after`, `escalate_after`, `notify`) y no muta estado: solo proyecta antiguedad/owner esperado y emite `clarification.sla_breached`. La identidad de una pregunta abierta es el run que la abrio (`openedRunId`), no solo `threadId`, porque el mismo workflow puede abrir ciclos posteriores. El barrido se ejecuta en el scheduler/outbox-worker existente antes de comment mirror; crea un comentario `system` idempotente y reusa `comment_mirror_jobs`. No hay broker, scheduler ni job type nuevo.

47. `acceptance.json` v2 expresa repo/cwd/scope; verify ejecuta solo el repo seleccionado.
    Core acepta `schemaVersion: 1` por compatibilidad y promueve `schemaVersion: 2` para nuevos artifacts con `repo`, `cwd` relativo y `scope` opcionales por criterio. `VerificationCheck` propaga `repo`, `cwd`, `command` y `scope`. El runner/CLI validan repo keys y bloquean `cwd` que escape del repo; un criterio de un repo configurado pero no seleccionado falla claro y bloquea el verify. No se preparan worktrees extra aqui: la ejecucion real multi-repo queda para 012.

48. `repo_context` es evidencia read-only local del runner para clarify.
    El workflow puede activar `repo_context` en `workflow_config`; el runner inspecciona solo repos declarados en `runner.yaml` y renderiza arbol/root files acotados en `.agentboard/context.md`, junto con hashes por repo y un `repoContextHash` combinado en `.agentboard/run.json`, `runs.output.repo_context` y `runs.output.repo_context_hash`. No hay credenciales, paths persistentes ni clones en el server. Si `technical-scope.json` ya declara repos, filtra por esos repos; si no, `repo_context: true` usa los repos configurados con limites estrictos.

49. Los adapters separan normalizacion pura de orquestacion con side effects.
    Jira y GitHub PRs mantienen clientes HTTP, auth, dedupe de deliveries, transacciones y llamadas a `workItems`/`comments` en `index.ts`; la interpretacion de payloads vive en `src/normalizers.ts` por provider. Los normalizers producen snapshots/planes puros (issue/comment/status/PR/agent-branch) testeables sin runtime. No se introduce runtime nuevo, DB access desde adapters ni plumbing outbox adicional.

50. Clarify conversa en el work item; Confluence es documentacion posterior.
    Los estados `clarify-business` y `clarify-technical` no publican artifacts en Confluence al terminar un run. Si falta informacion, el agente termina `waiting_on_human` y el runner manda comentarios que se espejan al proveedor del work item (Jira en el template software-team). Si la aclaracion queda lista, los artifacts se adjuntan como contexto versionado interno y pasan gates de `artifact.validate`; la publicacion en Confluence queda para documentacion posterior/curada, no para cada ciclo de clarify.

51. El contexto exacto entregado al agente es evidencia de auditoria del run.
    `run_context_evidence_snapshots` sigue siendo la seleccion de evidencia estable, pero ahora tambien persiste el `.agentboard/context.md` exacto que el runner entrega al executor: `rendered_context`, hash SHA-256, bytes, estimacion de tokens y timestamp de registro. El runner lo reporta por `POST /v1/runs/:id/delivered-context` justo despues de escribir el fichero y antes de invocar el agente; si no puede registrarlo, falla el run en vez de crear una ejecucion sin traza. Este dato es run-scoped y vive en el control plane para debugging, coste y auditoria; no se espeja a Jira ni a Confluence. El prompt wrapper local del BYO executor (por ejemplo comandos que anteponen `base-prompt.md`) sigue siendo responsabilidad del runner/host, pero el contrato auditado de AgentBoard es el contexto que controla y entrega.

52. Los integration tests no corren contra una base que no parezca de test.
    Los `*.integration.test.ts` solo se ejecutan cuando `DATABASE_URL` apunta a una base cuyo nombre contiene `test`; si falta `DATABASE_URL` o apunta a una base de trabajo/dev, quedan skipped. La unica salida explicita es `AGENTBOARD_ALLOW_NON_TEST_DATABASE=1`, pensada para ejecuciones manuales conscientes. Los unit tests no dependen de Postgres. Esto evita que una ejecucion accidental con `.env` contamine proyectos/runs reales.

53. `exit.to` auto-avanza tras un run exitoso si no hay requisito de salida.
    Un run `waiting_on_human` es el bloqueo de aclaracion; un run `succeeded` con artifacts validos no debe dejar la task aparcada en el mismo estado cuando el workflow declara `exit.to` y no declara `exit.requires`. Core auto-mueve la task como `system`, emite `task.state_changed` y dispara `on_enter` del siguiente estado. Si el estado exige `human_approve` o checklist, no hay auto-avance. En `software-team`, `clarify-business` auto-avanza a `clarify-technical` y `clarify-technical` auto-avanza a `ready-to-develop` cuando no hay preguntas tecnicas bloqueantes.

54. Las preguntas de clarify deben ser inferidas y auditables.
    El runner renderiza el `promptTemplate` del perfil como instrucciones directas en `.agentboard/context.md`; no queda enterrado solo en el JSON de metadata. En perfiles/workflows de clarify se anade un protocolo explicito: antes de preguntar, el agente debe revisar titulo, descripcion, conversacion, docs, evidencia, codigo/contexto de repo, scope tecnico, runs previos y config; las respuestas inferibles desde documentacion o codigo cuentan como respondidas. El agente debe separar intencion del usuario de mecanica AgentBoard: la config del workflow define artifacts y gates, pero no es el objetivo de negocio/tecnico salvo que la tarea lo diga. Solo puede preguntar decisiones todavia bloqueantes, una cada vez, y cada pregunta debe explicar por que no se pudo inferir de la documentacion/codigo/contexto y por que bloquea. Si pregunta, debe escribir `.agentboard/waiting-on-human` y el artifact `.agentboard/artifacts/clarification-question-analysis.md` con lo revisado, hechos conocidos, respuestas inferidas, interpretaciones descartadas, decisiones faltantes y preguntas generadas. Si no pregunta, el artifact debe incluir una auditoria concisa de evidencias, inferencias, supuestos residuales y siguiente paso.

55. Los avances internos de work items deben producir efectos externos retryable.
    Cuando un run de clarify termina sin preguntas, AgentBoard anade un comentario al work item con lo que el agente dedujo a partir de los artifacts de clarify; ese comentario usa el flujo existente de `comment_mirror_jobs`, asi que Jira lo recibe igual que una pregunta. Cuando `moveProjectTask` cambia una tarea con `externalProvider`, core encola `work_item_transition_jobs` salvo que el actor sea el propio provider/adaptador para evitar loops. El servidor procesa ese outbox con la capability `workItems.transition`; Jira invierte `statusMap` para encontrar el status destino y ejecuta la transition API. Los fallos quedan en dead-letter/retry junto al resto de outbox issues.

56. Reclamar una cola puede iniciar el trabajo mediante `claim_to`.
    `on_enter.mode: queue` puede declarar `claimTo`/`claim_to`; cuando `claimProjectTask` o `claimNextProjectTask` reclaman una tarea en ese estado, core aplica el cambio de estado en la misma transaccion que el lease, valida las transiciones/gates normales, emite `task.state_changed` con `reason: claim`, dispara `on_enter` del destino y encola `work_item_transition_jobs` si el work item esta espejado. En `software-team`, `ready-to-develop.on_enter.claim_to = in-progress`: clarify tecnico deja la tarea lista para desarrollo, y reclamarla es lo que la mueve a implementacion activa.

57. Las transiciones externas `skipped` no son exito operativo.
    Un `work_item_transition_job` solo se marca `succeeded` cuando el adapter devuelve `transitioned` o `unchanged`. Si devuelve `skipped` (por ejemplo mapping ambiguo/inexistente), el job queda `failed` con retry para que aparezca como outbox issue y no simule que Jira/GitHub se movio. Jira compara nombres de status/transiciones de forma case-insensitive y normalizando espacios, porque Jira puede devolver `ready to develop` aunque AgentBoard tenga `Ready to develop` en el mapping.

58. El contexto inicial del runner es un brief con archivos consultables, no un volcado largo.
    `.agentboard/context.md` debe priorizar instrucciones, contrato de salida, indices y rutas a evidencia; no debe embeber cuerpos completos de documentacion, evidencia ni repo context. El runner escribe esos cuerpos bajo `.agentboard/context/` (`task.md`, `conversation.md`, `previous-runs.md`, `docs/`, `evidence/`, `repo/`, `manifest.json`) y los registra en `run_context_evidence_snapshots.delivered_context_files` junto al `rendered_context`. Asi se conserva auditoria exacta y depuracion de costes sin crear context rot desde el primer turno. Clarify valida de forma determinista sus artifacts: si pregunta, exige una pregunta unica con respuesta recomendada y `clarification-question-analysis.md`; si no pregunta, `refined-spec.md`/`tech-spec.md` deben contener planes utiles con secciones obligatorias.

59. El sync manual de Jira importa comentarios y reanuda aclaraciones.
    En localhost no se puede depender de webhooks publicos de Jira, asi que `syncProjectIntegration` debe tener paridad con `comment_created`: ademas de issues/estado, Jira sync lee comentarios paginados por issue, descarta ecos `[agentboard]`, deduplica por `externalCommentId` y los inserta via `comments.addExternal`. Esa insercion usa la misma policy que los webhooks (`maybeResumeClarificationFromComment`), por lo que una respuesta humana en Jira crea un run `pending` con `resume_from` cuando el ultimo run esta `waiting_on_human`. Sin este camino, el boton Sync puede parecer correcto pero no desbloquea clarify.

60. Clarify no publica artifacts por fallback implicito.
    La publicacion de artifacts debe ser una accion explicita del workflow (`documentation.publish`) y nunca un efecto colateral del fallback historico de `finishRunWorkItem`. Los runs `clarify` adjuntan `refined-spec.md`, `tech-spec.md`, `acceptance.json` y `technical-scope.json` como ContextDocs internos y espejan comentarios a Jira; Confluence queda para documentacion posterior/curada. El fallback implicito tampoco corre para finishes no `succeeded`, para evitar que un fallback `failed` publique artifacts que el propio workflow rechazo.

## Deuda Activa

- (sin deuda activa)

## Gates Esperados

```sh
npx tsc -p tsconfig.json --noEmit
npx tsc -b --pretty false
pnpm test:unit
pnpm test
```
