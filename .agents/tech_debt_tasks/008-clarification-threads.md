# 008 - Modelo explicito de threads de clarificacion (como PROYECCION)

Estado: resuelto el 2026-06-29.

## Problema

La clarificacion no tiene entidad propia. Una pregunta vive como comentario de un
run `waiting_on_human`; la respuesta es cualquier comentario posterior; el estado
se reconstruye desde runs/comments/events.

## Restriccion de diseño (clave)

Las decisiones #34 (adopcion), #39 (audit) y #43 (dashboard) establecen el patron
del repo: **proyectar del event log, sin tabla paralela**. Y `roadmap.md §0.5/§5/§7`
declara que el mayor error interno ha sido sobre-construir infraestructura. Por eso
este plan NO crea dos tablas de dominio por defecto: modela el thread como una
PROYECCION sobre `events`/`comments`, y solo introduce estado mutable persistido si
la proyeccion demuestra no rendir.

## Objetivo

Hacer explicito que se pregunto, a quien, por que bloquea, que respuesta cerro el
bloqueo y que run se reanudo, project-scoped, sin reabrir el patron de tablas
paralelas.

## Arquitectura propuesta

### Nivel 1 (por defecto) - Proyeccion sobre el event log
1. Emitir eventos tipados en los puntos donde hoy hay heuristica implicita:
   - `clarification.question_opened` (al terminar un run `waiting_on_human`):
     payload `{ runId, workflow, agentProfileKey, question, reason?, audience?,
     askedCommentId, threadId }`. `threadId` = id estable derivado
     (p.ej. `task_id:workflow` o el run que abrio el primer waiting).
   - `clarification.question_answered` (al correlacionar la respuesta, ver 005a):
     payload `{ threadId, answeredCommentId, resumeRunId }`.
2. `getClarificationThread(projectId, taskKey)` = funcion de application layer que
   PROYECTA esos eventos a `{ threadId, status, question, askedBy, answeredBy,
   openedByRunId, closedByRunId }`. Espejo de `projectAudit`/`projectAdoption`.
3. API project-scoped (lectura derivada, sin tablas nuevas):
   - `GET /v1/projects/:id/tasks/:key/clarification`
   - `POST /v1/projects/:id/tasks/:key/clarification/:threadId/answer` -> escribe un
     comment correlacionado (reusa `addComment`) y deja que 005a cierre el thread.

### Nivel 2 (solo si la proyeccion no rinde) - estado mutable minimo
Si la consulta "pregunta pendiente" necesita indices/latencia que la proyeccion no
da, añadir UNA columna/tabla minima de estado (p.ej. `task_clarification_state`
con `task_id, open_thread_id, status`) como cache de la proyeccion, NO como nueva
fuente de verdad. Justificar el salto en una decision nueva en `.agents/decisions.md`
antes de implementarlo.

## Cambios de codigo

- Core: emitir los dos eventos en `finishRunWorkItem` (waiting) y en
  `maybeResumeClarificationFromComment` (005a).
- Core/application: `clarificationThread.ts` con la proyeccion.
- Server: dos rutas de lectura/answer + permisos en `http/auth.ts`.
- UI: mostrar "pregunta pendiente" desde la proyeccion, sin mezclar con el stream
  completo de comentarios.

## Invariantes

- Los comments siguen siendo el canal interoperable con Jira/GitHub.
- Adapters siguen DB-free.
- Una task tiene a lo sumo un thread abierto por workflow (lo enforza 005a).
- `threadId`/`question` viajan en `workflowConfig`/payload del resume para audit.

## Tests esperados

- Waiting run emite `clarification.question_opened`.
- Respuesta correlacionada emite `clarification.question_answered` y crea resume.
- Comentario no correlacionado no cierra el thread.
- La proyeccion muestra "pregunta pendiente" sin leer heuristicas de runs.
- El audit export muestra pregunta, respuesta y run reanudado.

## Definicion de hecho

- UI/API muestran la pregunta pendiente desde una proyeccion, no desde tablas
  nuevas (salvo decision explicita de Nivel 2).
- Cada resume tiene `threadId` en su payload/metadata.

## Evidencia de cierre

- Sin tablas nuevas: `packages/core/src/application/clarificationThreads.ts`
  proyecta `clarification.question_opened` y `clarification.question_answered`
  desde `events`.
- `finishRunWorkItem` emite `clarification.question_opened` con `threadId`,
  pregunta, audience y comentario preguntado cuando el run queda
  `waiting_on_human`.
- `maybeResumeClarificationFromComment` guarda `clarification_thread_id` en
  `workflowConfig`, incluye `threadId` en el payload de `run.created` y emite
  `clarification.question_answered` con comentario y run de resume.
- HTTP/API client exponen lectura y respuesta project-scoped.
- La UI de tareas muestra la pregunta abierta desde la proyeccion.

## Verificacion

```sh
npx tsc -p tsconfig.json --noEmit
npx vitest run packages/core/src/application/clarificationThreads.test.ts packages/core/src/policy.test.ts packages/core/src/application/runUseCases.test.ts packages/api-client/src/client.test.ts
npx vitest run packages/server/src/publicDashboard.test.ts
pnpm build
pnpm test:unit
npx vitest run packages/core/src/core.integration.test.ts packages/server/src/server.integration.test.ts
```

La ultima comprobacion de integracion queda skippeada sin `DATABASE_URL`.
