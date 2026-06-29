# AgentBoard Tech Debt

Fecha: 2026-06-26

Deuda tecnica identificada y aun no resuelta. Cada entrada apunta al codigo
concreto y al riesgo de producto.

**Las entradas estan ordenadas por prioridad de implementacion** (P0 primero). El
numero de entrada == numero de plan en `.agents/tech_debt_tasks/NNN-*.md`. La
banda Pn y las dependencias estan en cada titulo y en `## Bandas de prioridad`.

## 002 — Clarify read-only / artifact-only  · P0 · riesgo presente

`run.ts:339-453` commitea+pushea para CUALQUIER workflow con `exitCode===0` y verify
verde, y reporta `head` -> encola `pr_open_job` (#28). No existe `mutationPolicy`.
- Riesgo: un `clarify` que toque codigo abre un PR HOY. Bug actual, el mas barato de
  arreglar y casi standalone.
- Plan: `tech_debt_tasks/002-clarify-artifact-only.md`.

## 003 — Modelo de confianza del verify (C2/G2)  · P1

El verify es un booleano auto-reportado por el runner del cliente, sin atestacion.
- Evidencia: `core/src/application/taskVerification.ts:31` toma
  `input.verification.passed` tal cual. Los gates (epicas 04/14, policy
  `require_green_verify` #37) confian en ese booleano.
- Riesgo: para el ICP regulado/self-hosted (todo el wedge), un verify self-reported
  NO es governance auditable. Gap G2 de `roadmap/README.md`.
- Plan: `tech_debt_tasks/003-verify-trust-model.md`.

## 004 — Enforcement real de `exit.requires: human_approve`  · P1 · depende de 001

`doMoveTask` (`tasks.ts:409`) valida transiciones, decision.check y policy gates,
pero NUNCA lee `state.exit.requires`. El checklist el template lo marca "advisory".
- Riesgo: un worker/adapter con permiso de move avanza estados que parecen exigir
  aprobacion humana. Agravado por 001.
- Plan: `tech_debt_tasks/004-exit-requires-human-approve.md`.

## 005 — Correlacion de comentarios que reanudan clarify  · P2 (005a) / P4 (005b)

`onCommentAdded` (`policy.ts:84`) resume si el ultimo run esta `waiting_on_human`,
sin validar autor/tipo/correlacion; el dedup `${task.id}:${commentEventId}:${workflow}`
permite dos resumes concurrentes desde dos comentarios.
- Riesgo: ruido de Jira/GitHub/API dispara runs y puede correr dos clarify
  concurrentes sobre la misma task.
- Plan: `tech_debt_tasks/005-comment-resume-correlation.md`
  (005a politica de autor / 005b replyToken diferido).

## 006 — Clarify resume con contexto estable y cacheable  · P2 (006a) / P4 (006b)

El runner re-renderiza `context.md` con los bloques VOLATILES primero
(`run.ts:165-176`) e invalida el prefijo; el resume re-selecciona evidencia (#36) en
vez de reutilizar el snapshot anterior.
- Matiz: AgentBoard es BYO-agent; el cache de prompt lo gestiona el agente del
  cliente. Lo controlable es el orden del archivo + reuso de snapshot (006a barato);
  la particion/bundle (006b) es beneficio incierto.
- Plan: `tech_debt_tasks/006-clarify-resume-cache-stability.md`.

## 007 — Metadata persistente para routing por tarea  · P3 · habilita 011/009

`selectRunnerRepo` prioriza `repoKeyFromTask` -> `task.metadata`, pero ni el tipo
`Task` (`types.ts`) ni la tabla `tasks` tienen `metadata`. La prioridad
`task_metadata` es codigo muerto.
- Riesgo: routing por tarea fantasma; fuerza workflows artificiales.
- Plan: `tech_debt_tasks/007-task-metadata-routing.md`.

## 008 — Threads de clarificacion como PROYECCION  · P3

La clarificacion no tiene entidad propia; el estado se reconstruye desde
runs/comments/events.
- Restriccion de diseño: #34/#39/#43 establecen "proyectar del event log, sin tabla
  paralela", y `roadmap.md §0.5/§5/§7` alerta del sobre-build. El plan se modela como
  proyeccion, NO como dos tablas nuevas.
- Plan: `tech_debt_tasks/008-clarification-threads.md`.

## 009 — Contrato tecnico de alcance (technical-scope.json)  · P3 · capstone

`technical-clarifier` produce `tech-spec.md` y `acceptance.json`, pero no un artifact
tipado de alcance ejecutable (repos afectados, componentes, owners, riesgos, no-go
zones, comandos, rollout).
- Es el capstone del cluster multi-repo: 011 y 012 cuelgan de el.
- Plan: `tech_debt_tasks/009-technical-scope-contract.md`.

## 010 — SLA, owner y escalacion de `waiting_on_human`  · P3

Un run `waiting_on_human` libera el lease y espera indefinidamente: sin timeout,
re-notificacion, owner ni escalacion.
- Riesgo: una task puede quedar parada en clarify para siempre. Mina la tesis de
  producto (los tickets mal especificados son el cuello de botella).
- Plan: `tech_debt_tasks/010-clarification-sla.md`.

## 011 — Acceptance y verify repo-scoped  · P4 · depende de 007 y 009

`acceptance.ts` esta en `schemaVersion: 1` sin `repo`/`cwd`; el verify del runner
ejecuta cada criterio `command` en el cwd del repo seleccionado.
- Riesgo: tareas front/back/infra pueden aprobar con checks incompletos o en el repo
  equivocado. Prematuro hasta que exista clarify multi-repo real.
- Plan: `tech_debt_tasks/011-repo-scoped-acceptance.md`.

## 012 — Contexto multi-repo read-only para clarify  · P4 · depende de 009

Cada run selecciona un solo repo; una clarificacion tecnica no puede inspeccionar
front/back/infra a la vez sin worktrees mutables de todos.
- Riesgo: specs parciales, preguntas pobres, acceptance que no cubre impactos
  cruzados. Diferir hasta demanda real.
- Plan: `tech_debt_tasks/012-clarify-multi-repo-context.md`.

## Bandas de prioridad

```text
P0  Seguridad/integridad, barato, casi standalone   -> implementar PRIMERO, juntos
    002  clarify artifact-only                       (bug actual)

P1  Integridad de governance = el wedge regulado
    003  modelo de confianza del verify (C2/G2)
    004  exit.requires real, atado a RBAC            (depende de 001)

P2  Loop de clarify correcto (rebanadas baratas, sin tablas)
    005a politica de autor + anti-concurrencia
    006a reordenar context.md + reuse de snapshot

P3  Estructura de spec (incremental, project-scoped)
    007  tasks.metadata jsonb
    008  clarification threads como proyeccion
    009  technical-scope.json (capstone)
    010  SLA de clarificacion

P4  Profundidad multi-repo (diferir hasta demanda real)
    011  acceptance repo-scoped       (<- 007, 009)
    012  contexto multi-repo          (<- 009)
    006b particion/bundle de contexto (beneficio incierto)
    005b replyToken HTML              (fragil)
```

Aristas duras (no romper sin actualizar este grafo):
`004 <- 001` · `012 <- 009` · `011 <- 007, 009` · `008 -> proyeccion de events`.
002 desbloquea P1: no construir governance sobre verify no confiable.

Primero a implementar: **002** (P0 con riesgo presente, barato, sin dependencias).

No tocar todavia: 008 con tablas, 006b, 012 indexador completo, 005b replyToken, 011
antes de 009. Nada de plumbing/outbox nuevo (freeze #31).

## Resueltas

- ~~Identidad de transicion confiable (C1)~~ - resuelto. `move` ignora `actor` del
  body y audita `getAuth(req).name`; el API client dejo de enviar actor en
  `/tasks/:key/move`. Las rutas HTTP de claim/release/done separan actor
  autenticado de `worker` operativo para que el event log no dependa de strings del
  body. Ver `packages/server/src/http/routes/projectTasks.ts`,
  `packages/server/src/http/routes/taskRouteOperations.ts` y
  `packages/core/src/tasks.ts`.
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
</content>
