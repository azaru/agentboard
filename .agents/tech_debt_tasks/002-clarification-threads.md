# 002 - Modelo explicito de threads de clarificacion

## Problema

La clarificacion no tiene entidad propia. Una pregunta vive como comentario de un
run `waiting_on_human`; la respuesta es cualquier comentario posterior; el estado
se reconstruye desde runs/comments/events.

## Objetivo

Crear un modelo project-scoped de threads/preguntas que haga explicito que se
pregunto, a quien, por que bloquea, que respuesta cerro el bloqueo y que run se
reanudo.

## Arquitectura propuesta

1. Nueva tabla `clarification_threads`.
   - `id`, `project_id`, `task_id`, `workflow`, `agent_profile_key`, `status`.
   - `opened_by_run_id`, `closed_by_run_id`, `created_at`, `closed_at`.
2. Nueva tabla `clarification_questions`.
   - `id`, `thread_id`, `question`, `reason`, `audience`, `required_role`,
     `status`, `asked_comment_id`, `answered_comment_id`.
   - `metadata` para opciones, impacto y fuentes citadas.
3. `waiting_on_human` deja de ser solo estado de run.
   - Al terminar un run con `waiting_on_human`, core crea/actualiza thread y
     question dentro de la misma transaccion.
4. API project-scoped:
   - `GET /v1/projects/:id/tasks/:key/clarification`
   - `POST /v1/projects/:id/tasks/:key/clarification/:questionId/answer`
   - La ruta de comments sigue funcionando, pero el flujo estructurado es preferido.

## Cambios de codigo

- `finishRunWorkItem`: interpretar comments de waiting como pregunta estructurada
  cuando sea posible.
- `comments.addComment`: enlazar comentario a pregunta activa si corresponde.
- `onCommentAdded`: pasar a consultar thread/question activa.
- UI: mostrar pending clarification en task detail/memory sin mezclarlo con todo
  el stream de comentarios.

## Invariantes

- Los comments siguen siendo el canal interoperable con Jira/GitHub.
- Adapters siguen DB-free; usan runtime/ports para addExternal.
- Una task puede tener varios threads historicos, pero solo un thread abierto por
  workflow/capability salvo decision contraria.

## Tests esperados

- Waiting run crea thread/question.
- Respuesta cierra question y crea resume run.
- Comentario no correlacionado no cierra question.
- External comment de Jira/GitHub se enlaza igual que comment API.

## Definicion de hecho

- El UI/API puede mostrar "pregunta pendiente" sin leer heuristicas de runs.
- Cada resume tiene `threadId`/`questionId` en `workflowConfig` o metadata.
- El audit export muestra pregunta, respuesta y run reanudado.
