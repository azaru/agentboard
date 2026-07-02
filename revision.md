# Revisión profunda de AgentBoard

> Auditoría hostil de nivel staff sobre el estado del repositorio a fecha 2026-07-02.
> Metodología: lectura real del código por capas (core/dominio, persistencia/SQL,
> HTTP/servidor, runner/CLI, adapters/contratos), verificación empírica de los
> hallazgos que dependen de catálogo/plan de Postgres, `pnpm check` en verde
> (typecheck limpio, 746/746 tests unitarios, 110 ficheros) y auditoría de higiene
> del repositorio (git, scripts, CI y archivos de publicación). Esta revisión
> reconcilia la auditoría previa de arquitectura/portfolio con una pasada hostil
> de seguridad/corrección; las notas no miden exactamente lo mismo.

## Veredicto global

**6.5 / 10.**

La arquitectura base sí transmite senior/staff: boundaries auto-verificados por
tests, `FOR UPDATE SKIP LOCKED`, contratos Zod estrictos, adapters por ports y
disciplina de `execFile`. Lo que baja la nota no es la estructura general, sino
bordes de seguridad/corrección que un equipo crítico marcaría: autorización
cross-project, saneado de input del runner, replay de atestaciones, fencing de
jobs, migraciones concurrentes, índices operativos y transacciones incompletas.
Los tests verdes demuestran amplitud, pero todavía no cubren suficientes caminos
negativos de seguridad/compliance.

Como pieza de portfolio, la lista de críticos + majors de abajo es cerrable en unos
días, cada uno con un test negativo que hoy falla y mañana pasa. Un historial que
muestre "encontré estos fallos y los cerré con tests de regresión" es una señal más
fuerte que un repo que nunca los tuvo.

### Reconciliación con la auditoría previa

- La nota previa de arquitectura/código (~8) sigue siendo defendible si se mide
  diseño, contratos, boundaries y cobertura nominal.
- Esta nota global baja a 6.5 porque pondera más seguridad, corrección de dominio
  y readiness para escrutinio hostil.
- Las críticas de portfolio previas ya están parcialmente mitigadas en el
  workspace actual: `README.md`, `.github/`, `LICENSE`, `CONTRIBUTING.md`,
  `SECURITY.md`, `.node-version`, scripts `check`/`typecheck`/`test:integration`
  y `.env.example` mejoraron. El problema restante es que varios de esos archivos
  siguen sin commitear.
- Los hallazgos marcados como DB/EXPLAIN se verificaron contra el Postgres local.
  El path traversal del runner se confirma por lectura del flujo y no se ejecutó
  con payload destructivo en esta pasada.

---

## Hallazgos verificados

### Críticos

1. **Bypass del control de compliance (confirmado por lectura de flujo).**
   `alignExternalWorkItemState` (`packages/core/src/application/externalWorkSync.ts:334`)
   captura *cualquier* `InvalidTransitionError` y cae en `forceAlignExternalWorkItemState`
   (`:423-442`), que hace `moveTaskRowToState` directo **sin re-evaluar ningún gate**.
   La raíz es de modelado: `InvalidTransitionError` (`packages/core/src/errors.ts:25`)
   es una sola clase sin código discriminador, y tanto los policy gates
   (`packages/core/src/application/taskUseCases.ts:463`) como los exit-requirements
   (`:504`) lanzan esa misma clase. Resultado: un bloqueo de `require_green_verify` /
   `require_human_approval` —la característica insignia de las decisiones #37/#44 para
   sectores regulados— es indistinguible de "transición no declarada" y se salta
   silenciosamente por la ruta de sync/webhook de Jira. Un humano moviendo el issue en
   Jira a "Done" fuerza la task a `done` sin verify verde.
   **Fix:** separar `InvalidTransitionError` en clases con código (o distinguir
   "no en el grafo" de "gate bloqueado") para que `align*` no bypasse gates.

2. **Path traversal en el runner (confirmado por lectura; no ejecutado por ser destructivo).**
   `packages/runner/src/worktree.ts:73-79` concatena `taskKey` (string que viene del
   servidor) sin sanear al construir el directorio del worktree, mientras que `repoKey`
   sí se sanea con `safePathSegment`. Un `taskKey = '../../../../tmp/pwned'` escapa del
   directorio de worktrees y permitiría `git worktree add` en una ruta arbitraria — un
   primitivo de escritura en disco dirigido por una respuesta del servidor, contra el
   propio modelo de confianza "servidor semi-confiable" del proyecto.
   **Fix:** sanear `taskKey` con `safePathSegment` antes de construir el slug.

3. **Replay de atestaciones de verify.**
   El HMAC de verify (`packages/runner/src/attestation.ts` +
   `packages/server/src/http/verificationAttestation.ts:45-77`) firma solo los campos
   del resultado, **sin `runId`/`taskKey`/nonce/timestamp**. Cualquiera con permiso
   `projects:tasks:verify` puede capturar una atestación válida y reusarla en otra task
   para marcarla `trust:'attested'` sin ejecutar nada. Rompe la garantía de
   auditabilidad de la decisión #44.
   **Fix:** incluir `runId` (y un nonce/expiry emitido por el servidor) dentro del
   payload firmado, verificado server-side contra el run reportado.

4. **`DELETE /v1/projects/:id` puede petar por FK (confirmado en migración y catálogo DB).**
   `packages/core/migrations/001_init.sql:141-142`: `api_keys` es la única de 17 FKs a
   `projects` que **no** es `ON DELETE CASCADE` (`confdeltype='a'` frente al `'c'` de las
   otras 16). Si se mintó un token worker/adapter scoped a un proyecto —el patrón normal
   para runner/adapters— borrar el proyecto lanza un error de FK sin capturar
   (`packages/server/src/http/routes/projects.ts:84-86`, sin try/catch) que llega crudo
   al cliente como 500. Contradice literalmente la decisión #26 ("delete cascada a todo").
   El test de cascade no cubre este caso.
   **Fix:** `ON DELETE CASCADE` (o `SET NULL`) en `api_keys.project_id`/`organization_id`.

5. **Rollback destructivo en finish de run (core).**
   Cuando la validación de artefactos de clarify falla, se escribe el evento de auditoría
   que explica el fallo e *inmediatamente* se hace `throw` dentro del mismo
   `withTransaction` (`packages/core/src/application/workflowActionEngine.ts:195-230`,
   invocado desde `packages/core/src/application/runUseCases.ts:546`), que hace ROLLBACK
   y descarta el propio registro de auditoría. Peor: si un `succeeded` no puede
   auto-avanzar por un checklist sin marcar (`exit.requires: {checklist:[...]}`, decisión
   #53), el `finishRunWorkItem` entero revierte y **el run queda `running` para siempre**
   (no hay TTL en runs). Casos de uso ordinarios dejan runs zombis sin traza.
   **Fix:** persistir el registro de auditoría fuera de la tx que revierte; no bloquear
   el finish por un requisito de exit no cumplido (dejar la task donde está y reportar).

### High

6. **IDOR en los endpoints de integraciones.**
   Los 5 endpoints de `packages/server/src/http/routes/projectIntegrations.ts:28-136`
   nunca llaman a `requireProjectAccess`, a diferencia de *todos* los demás registrars.
   `'projects:integrations:list'` está concedido a `['admin','worker','adapter']`
   (`packages/server/src/http/auth.ts:27`), así que un token worker scoped a proyecto A
   puede hacer `GET /v1/projects/B/integrations` y leer config (claves de Jira, repos de
   GitHub, spaces de Confluence), `credentialsRef` y `hasCredentials` de cualquier
   proyecto. Es una omisión pura; ningún test lo detecta porque todos usan token admin.
   **Fix:** añadir `requireProjectAccess(identity, project.id, reply)` en los 5.

### Majors

7. **Firma del webhook de GitHub sobre JSON re-serializado, no bytes crudos.**
   `packages/adapter-github-prs/src/index.ts` calcula el HMAC sobre
   `JSON.stringify(request.body)` (objeto ya parseado por Fastify), no sobre los bytes
   crudos que GitHub firmó. `JSON.stringify(JSON.parse(raw))` no es byte-idéntico → los
   deliveries reales de GitHub pueden ser rechazados como `401 invalid_signature`,
   rompiendo el flujo verify-gated de PR (decisión #33) sin fallback. **El test enmascara
   el bug** porque calcula la firma esperada del mismo modo frágil.
   **Fix:** capturar el raw body (content-type parser) y firmar sobre él.

8. **`head` perdido si `finishRun` falla tras un push exitoso.**
   `packages/runner/src/run.ts:411-439`: el fallback re-reporta el run como `failed`
   descartando `head` y `verification`. Como `pr_open_job` solo se encola cuando
   `finishRun` reporta `head` (decisión #28), la rama queda pusheada en el remoto con el
   PR nunca abierto y la task en `failed`, sin reconciliación.
   **Fix:** incluir `head`/`verification` en el reporte de fallback; añadir un job de
   reconciliación de ramas pusheadas-pero-no-reportadas.

9. **Cero timeouts/backoff en todo el HTTP saliente.**
   Ni `AbortController`/`signal`/`timeout` ni manejo de `429`/`Retry-After` en
   adapter-jira, adapter-github-prs, adapter-confluence ni `api-client`
   (`packages/api-client/src/http.ts:45`). Un Jira/GitHub/Confluence lento cuelga al
   llamante indefinidamente — incluido el outbox-worker single-thread.
   **Fix:** timeout + backoff exponencial con respeto a `Retry-After` en el transporte.

10. **Búsqueda semántica sin dimensión fija ni índice ANN.**
    `packages/core/migrations/019_semantic_memory_pgvector.sql:17` declara
    `embedding vector` sin `vector(n)`, y no hay índice `ivfflat`/`hnsw` en ninguna
    migración → cada búsqueda es un `<=>` exacto O(n) (seq scan) en el hot path de
    gathering de contexto, y es estructuralmente imposible indexar sin otra migración.
    **Fix:** fijar `vector(n)`, añadir índice HNSW/IVFFlat y un `CHECK (vector_dims = dimensions)`.

11. **Reclaim de outbox degradado + tablas sin purga (verificado con EXPLAIN en `memory_embedding_jobs`).**
    La rama `status='running'` del claim (`packages/core/src/retryableJobs.ts:113-138`)
    no puede usar los índices parciales (`WHERE status IN ('pending','failed')`) → el
    planner elige `Seq Scan` en la tabla verificada. El mismo patrón de índice parcial
    existe en el resto de outboxes. Corre en cada tick de poll para las tablas de jobs, y
    **no hay purga de filas `succeeded`/`failed`** en ningún sitio → crecen para siempre.
    **Fix:** índice que cubra la rama `running`; job de retención/purga.

12. **Job-completion sin fence pierde re-index requests.**
    `markRetryableJobSucceeded`/`markRetryableJobFailed`
    (`packages/core/src/retryableJobs.ts:140-176`) actualizan `WHERE id=$1` sin guardia
    de `status='running'`/owner (a diferencia de `finishRun`), y
    `enqueueSemanticMemoryIndexJob` hace `ON CONFLICT ... DO UPDATE SET status='pending'`
    incondicional. Un worker que termina puede pisar un `pending` recién re-encolado y
    perder la re-indexación silenciosamente.
    **Fix:** fence `WHERE id=$1 AND status='running'` al marcar completado.

13. **`migrate.ts` sin advisory lock.**
    `packages/core/src/migrate.ts:14-56` hace SELECT → readFile → BEGIN/INSERT/COMMIT sin
    `pg_advisory_lock`. Dos instancias arrancando a la vez (server + outbox-worker en
    deploy, o réplicas) pueden pasar ambas el check "no aplicada" antes de que ninguna
    commitee y ejecutar la misma DDL.
    **Fix:** envolver el apply en `pg_advisory_lock`.

14. **Cascade de `events` borra el log de auditoría.**
    `packages/core/migrations/001_init.sql:86`: `events.project_id ... on delete cascade`.
    Intencional (decisión #26) pero en tensión con #39/#44/#65, que posicionan el event
    log como trail de compliance para el ICP de sectores regulados. Un `DELETE` de
    proyecto borra irrecuperablemente toda la auditoría, incluyendo evidencia de verify
    y policy gates.
    **Fix:** soft-delete o export-then-delete antes del borrado físico.

15. **N+1 en el hot path de contexto.**
    `packages/core/src/semanticMemory.ts:539-561` emite una query de `context_docs` por
    cada task similar, invocado en casi cada entrada de estado (decisiones #36/#54/#58).
    **Fix:** batch con `WHERE task_id = ANY($1)`.

16. **Tres heurísticas divergentes de "¿actor automático?".**
    `isAutomationPrincipal` (`domain/taskTransitions.ts:62`),
    `isAutomatedCommentAuthor` (`policy.ts:65`) e `isPolicyGateAutomationActor`
    (`domain/policyGates.ts:42`) implementan la misma regla de tres formas distintas; la
    de policy gates **no comprueba `startsWith('runner-')`** ni recibe `role`, así que un
    runner llamado `runner-1` cuenta como aprobación humana bajo `require_human_approval`.
    Agravado por `packages/server/src/http/routes/projectTasks.ts`: `/claim`, `/release`
    y `/claim-next` pasan solo `name` (sin `role`), desactivando el check `role==='adapter'`.
    **Fix:** un único helper de dominio compartido que reciba el principal completo.

17. **Mutaciones de task no transaccionales.**
    `updateProjectTaskMetadata` (`taskUseCases.ts:309`), `releaseProjectTask` (`:817`) y
    `markTaskExternalDeleted`/`restoreTaskExternal` (`:894`) hacen la mutación de fila y
    el `appendEvent` como dos statements sueltos contra `db` (sin `withTransaction`, sin
    `FOR UPDATE`). Un crash entre ambos deja cambio de estado sin evento de auditoría.
    Además `updateProjectTaskMetadata` reporta un `previous` potencialmente stale (lee sin
    lock, luego UPDATE ciego).
    **Fix:** envolver mutación + evento en una transacción; CAS en metadata.

### Menores / nits

- **XSS por `href` con esquema sin validar.**
  `packages/server/public/app.js:1730-1733` (`memoryLink`): `esc()` solo escapa
  `& < > "`, no valida `http(s):`. Un `javascript:` en `doc.url`/`decision.sourceUrl`
  (provenientes de Confluence/Jira) ejecuta al hacer clic; agravado por el token en
  `localStorage`. Es el único sink inseguro de ~40 revisados.
- **Fuga de mensajes de error internos.** `packages/server/src/app.ts:20-42` devuelve
  `error.message` verbatim en el fallback (errores crudos de Postgres, `TypeError`s), y
  como Fastify parsea el body antes del preHandler, un JSON malformado sin auth también
  lo recibe.
- **`GET /v1/projects/:id/tasks` sin paginación.** `ListTasksFilterSchema` no tiene
  `limit`; es el único list endpoint sin clamp server-side.
- **Secret del webhook de Jira en query string** (`adapter-jira/src/index.ts:409-422`) —
  la comparación es constant-time (correcta), pero query strings acaban en logs de proxy
  con más facilidad que headers. GitHub lo hace bien (HMAC en header).
- **Token de SSE en query param** — limitación de EventSource, pero es el mismo token de
  larga vida y full-privilege; una captura de logs es fuga de credencial.
- **Echo-detection spoofeable** — `startsWith('[agentboard]')` en los normalizers de
  Jira y GitHub descarta comentarios humanos legítimos que empiecen por ese literal,
  rompiendo el reanudado de clarify (decisiones #59/#46).
- **ADF pierde menciones/emoji** — `flattenAdf` (`adapter-jira/src/normalizers.ts:13`)
  solo extrae `node.text`/`content`; `@bob` y `👍` desaparecen sin traza.
- **`api-client/runs.ts:19-52`** lanza `Error` plano en vez de `AgentBoardApiError`, a
  diferencia del resto del paquete → rompería los exit codes del CLI si algo los envuelve.
- **`LIMIT ${limit}` interpolado** en `runs.ts:258` y `events.ts:79` (no bound, no clamp);
  hoy todos los callers pasan literales, pero es el único numérico sin parametrizar.
- **`attachContext` optimistic loop** con 5 reintentos fijos sin backoff (`context.ts:35`).
- **Duplicación**: canonicalización de atestación copiada entre runner y server; idiom de
  dispatch `'totalCount' in db` copiado ×4; builders de secciones markdown duplicados.
- **Confluence**: paginación por cursor sin cap de iteraciones; `confluenceStorageToMarkdown`
  con manejo de macros/CDATA impredecible.

---

## Lo que está bien hecho

No es humo — un panel debe valorarlo:

- **Boundaries hexagonales reales y auto-verificados**: tests de import-boundary
  (`packages/core/src/domain/import-boundary.test.ts`) fallan si el dominio importa `pg`
  o la capa infra. Es enforcement, no convención.
- **Sin inyección SQL explotable**: todo identificador dinámico pasa por
  `assertIdentifier`; todos los valores por placeholders `$n`.
- **Concurrencia bien donde se usa**: `FOR UPDATE SKIP LOCKED` para claim multi-worker,
  CAS de lease sin TOCTOU, `finishRun` fenced en `status='running' AND worker=$x`,
  `ON CONFLICT DO NOTHING` idempotente en snapshots de contexto.
- **Comparaciones timing-safe correctas** (con zero-padding), dedupe de webhooks
  transaccional antes de mutar, atestación con `verified:true` solo server-side.
- **Contratos Zod `.strict()`** en todo el paquete, sin un solo `.passthrough()`;
  versionado discriminado v1/v2 de `acceptance`.
- **Disciplina de `execFile` array-form** en el runner elimina inyección de shell;
  check de escape de `cwd` (`resolveCriterionCwd`) textbook-correcto.
- **AES-256-GCM** con verificación de auth-tag y validación estricta de 32 bytes.
- **Índices parciales de buen gusto**, tsvector+GIN con fallback léxico, dead-letter
  model del outbox consistente y DRY.
- **Disciplina de tipos excepcional**: 1 solo `any` y 1 `as any` en 294 ficheros, cero
  `@ts-ignore`, cero TODO/FIXME.
- **SSE** con heartbeat y cleanup correctos; per-job error isolation en el worker.

---

## Puntuación por categorías

| # | Categoría | Nota | Notas |
|---|---|------|-------|
| 1 | Arquitectura y diseño | 8.2 | Boundaries reales y enforced. Resta: `InvalidTransitionError` único mezcla grafo inválido y gates bloqueados. |
| 2 | Calidad de código / tipos | 8 | Muy poco `any`, cero `@ts-ignore`. Resta: heurística de automation triplicada, dispatch idiom repetido. |
| 3 | Corrección de dominio | 5 | Bypass de gates, rollback destructivo y runs potencialmente zombis en flujos ordinarios. |
| 4 | Seguridad | 4.5 | IDOR + path traversal + replay de atestación + XSS + firma frágil + error leak. La más dañada. |
| 5 | Concurrencia / transacciones | 5.5 | Primitivas fuertes, aplicación inconsistente: mutaciones sin tx, rollback destructivo, jobs sin fence. |
| 6 | Persistencia / modelo de datos | 6 | Sin SQL injection evidente; SKIP LOCKED bien. Resta: FK de `api_keys`, vector sin índice, migrate sin lock, cascade de audit. |
| 7 | Integraciones / adapters | 5.5 | Dedupe y timing-safe buenos, pero firma re-serializada, echo spoofeable, ADF pierde menciones, sin backoff. |
| 8 | Testing y quality gates | 6.5 | 746 tests verdes y buen breadth; faltan negativos de seguridad/compliance, coverage gate y lint. |
| 9 | API, contratos y DX | 7.5 | Zod estricto, `api-client`, exit codes semánticos. Resta: drift en `runs.ts`, tasks sin paginación, sin OpenAPI. |
| 10 | Portfolio / CI / documentación | 6.5 | README/CI/licencia/security mejoraron en workspace; resta commitearlos y cerrar críticos antes de publicar. |

**Media ponderada → 6.5 / 10.**

---

## Plan de acción antes de publicar (orden recomendado)

1. **Commitear la capa de publicación**: `README.md`, `package.json`, `.env.example`,
   `.github/`, `.node-version`, `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md` y esta
   revisión. Ahora mismo parte de esa capa está modificada o sin trackear; el repo
   publicado desde `main` saldría sin CI/licencia/security y con README anterior.
2. **IDOR de integraciones** (#6) y **bypass de policy gate** (#1) — los dos fallos de
   autorización/compliance más visibles.
3. **`api_keys` FK** (#4) + **path traversal** (#2) + **replay de atestación** (#3).
4. **Rollback destructivo** (#5) — que la validación no descarte su propia auditoría ni
   deje runs `running` eternos.
5. **Índice vectorial** (#10) + **fencing de jobs** (#12) + **advisory lock** (#13).
6. **Linter (Biome)**, activar logger estructurado de Fastify y auditar/actualizar devdeps
   (`vitest`/`vite`) con una herramienta de seguridad antes de afirmar vulnerabilidades.
7. **Un test negativo por cada crítico** — que falle hoy y pase tras el fix. En un PR, esa
   es la señal de senior que un panel busca.
8. Limpiar las 31 ramas locales `agentboard/*`. El workflow agéntico se puede contar como
   feature en el README, pero no hay que inventar una narrativa: el repo debe poder
   defenderse por sus contratos, tests y commits.

Con los puntos 1-5 cerrados, la nota de este mismo panel sube con facilidad a la franja 8.
