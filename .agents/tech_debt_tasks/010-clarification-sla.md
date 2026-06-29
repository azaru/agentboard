# 010 - SLA, owner y escalacion de `waiting_on_human`  [P3]

Estado: resuelto el 2026-06-29.

## Problema

Un run que termina `waiting_on_human` libera el lease y la task espera
indefinidamente. No hay timeout, re-notificacion, owner esperado ni escalacion:
nadie owna la pregunta abierta. Para un "control plane de SDLC con estado" una task
puede quedar parada en clarify para siempre sin senal, lo que mina la tesis de
producto (el cuello de botella son los tickets mal especificados, no resolverlos
rapido).

## Objetivo

Que una pregunta de clarificacion abierta tenga owner esperado, antiguedad visible y
una escalacion definida, sin introducir scheduler nuevo de plumbing (freeze #31).

## Arquitectura propuesta

1. Apoyarse en la proyeccion de threads (002): un thread `open` tiene
   `openedAt`, `audience`/`required_role` y antiguedad derivada.
2. Exponer "preguntas pendientes y su antiguedad" en:
   - el dashboard project-scoped (#43) como panel,
   - el endpoint de adopcion/metricas (#34) como metrica (p.ej. p50/p95 de tiempo en
     `waiting_on_human`).
3. Escalacion declarativa por estado en el DSL (opt-in), sin rules engine:
   - `clarify_sla: { warn_after, escalate_after, notify }`.
   - Al superar el umbral, emitir `clarification.sla_breached` (no muta estado).
4. Reusar el outbox existente (comment mirror) para la notificacion externa, sin
   crear un tipo de job nuevo a mano (respeta #31): la notificacion es un comment.

## Cambios de codigo

- DSL config: campo opcional `clarify_sla` validado en `config.ts`.
- Core/application: derivar antiguedad de la proyeccion y emitir
  `clarification.sla_breached` cuando un proceso de barrido lo detecte (reusar el
  scheduler/worker existente, no uno nuevo).
- Dashboard/adoption: panel y metrica de antiguedad de `waiting_on_human`.

## Invariantes

- No se introduce broker ni scheduler nuevo (#8, #31): se reusa outbox + el barrido
  ya existente.
- El SLA no muta el estado de la task automaticamente; solo notifica/escala y deja
  evidencia en el event log.

## Definicion de hecho

- Una pregunta abierta muestra antiguedad y owner esperado en el dashboard.
- Superar el umbral emite `clarification.sla_breached` y notifica via comment.
- Existe una metrica de tiempo en `waiting_on_human` sobre datos reales.

## Evidencia de cierre

- `clarify_sla` queda validado en `config.ts` y el template `software-team`
  configura `warn_after: 2d`, `escalate_after: 5d`, `notify.comment: true` para
  business/technical clarify.
- `workflow_config.required_role` se guarda en `clarification.question_opened` y
  la proyeccion de SLA muestra owner esperado, antiguedad, estado `open/warning/escalated`
  y umbrales.
- `processClarificationSlaBreaches` barre preguntas abiertas desde el event log,
  deduplica por `openedRunId`, emite `clarification.sla_breached`, crea un comentario
  `system` idempotente y encola los `comment_mirror_jobs` existentes.
- El scheduler/outbox-worker existente ejecuta el barrido antes de comment mirror;
  no se crea broker, scheduler ni job type nuevo.
- Dashboard, metrics y adoption exponen preguntas abiertas y p50/p95/open count de
  `waiting_on_human`.
- Decision #46 fija el contrato.

## Verificacion

```sh
node --check packages/server/public/app.js
npx tsc -p tsconfig.json --noEmit
npx vitest run packages/core/src/application/clarificationSla.test.ts packages/core/src/config.test.ts packages/core/src/projectMetrics.test.ts packages/core/src/projectAdoption.test.ts packages/core/src/projectDashboard.test.ts packages/server/src/outboxScheduler.test.ts packages/server/src/http/routes/projectDashboard.test.ts packages/server/src/http/routes/projectAdoption.test.ts packages/server/src/publicDashboard.test.ts packages/core/src/application/runUseCases.test.ts
pnpm build
pnpm test:unit
npx vitest run packages/core/src/core.integration.test.ts packages/server/src/server.integration.test.ts
```

La comprobacion de integracion queda skippeada sin `DATABASE_URL`.
