# AgentBoard Tech Debt

Fecha: 2026-06-26

Deuda tecnica identificada y aun no resuelta. Cada entrada apunta al codigo
concreto y al riesgo de producto, para no perderla.

## Activa

1. `clarify` en resume recompone demasiado contexto y castiga el cache hit del LLM.
   - Evidencia: `onCommentAdded` crea un run nuevo con `resume_from`, pero
     `getRunWorkItem` vuelve a construir el work item completo y el runner vuelve
     a renderizar `.agentboard/context.md` con ids/run metadata variables.
   - Riesgo: cada respuesta humana invalida prefijos grandes de prompt, sube coste
     y latencia, y hace menos predecible el loop de clarificacion.
   - Plan: `.agents/tech_debt_tasks/001-clarify-resume-cache-stability.md`.

2. No existe entidad explicita de thread/pregunta de clarificacion.
   - Evidencia: el historial vive repartido entre `comments`, `runs`,
     `context_docs`, `events` y `run_context_evidence_snapshots`; `resume_from`
     es solo un puntero a run anterior.
   - Riesgo: no hay correlacion pregunta-respuesta, estado de pregunta pendiente,
     owner esperado ni auditoria fina del dialogo.
   - Plan: `.agents/tech_debt_tasks/002-clarification-threads.md`.

3. Cualquier comentario puede reactivar un `waiting_on_human`.
   - Evidencia: `onCommentAdded` mira el ultimo run de la task y resume si esta
     `waiting_on_human`, sin validar thread, destinatario, autor, tipo de comentario
     ni si es respuesta a la pregunta activa.
   - Riesgo: ruido de Jira/GitHub/API puede disparar runs, consumir tokens y
     producir decisiones sobre senales no intencionales.
   - Plan: `.agents/tech_debt_tasks/003-comment-resume-correlation.md`.

4. `clarify` no esta endurecido como modo read-only/artifact-only.
   - Evidencia: los perfiles de clarificacion dicen por prompt que deben preguntar
     o adjuntar artifacts, pero el runner siempre crea worktree y
     `commitAndPushBranch` puede commitear cambios si el agente toca codigo.
   - Riesgo: un clarifier puede modificar codigo accidentalmente antes de que
     exista `tech-spec.md`/`acceptance.json`.
   - Plan: `.agents/tech_debt_tasks/004-clarify-artifact-only.md`.

5. `clarify` no tiene contexto multi-repo read-only de primera clase.
   - Evidencia: el runner soporta `repos[]`, pero cada run selecciona un solo repo.
     La deuda no es el multi-repo de implementacion ya cerrado por roadmap 15,
     sino que la clarificacion tecnica pueda inspeccionar front/back/infra a la vez
     sin preparar worktrees mutables de todos.
   - Riesgo: specs tecnicas parciales, preguntas pobres y `acceptance.json` que no
     cubre impactos cruzados entre repos.
   - Plan: `.agents/tech_debt_tasks/005-clarify-multi-repo-context.md`.

6. `exit.requires: human_approve` esta modelado, pero no es un gate fuerte por si solo.
   - Evidencia: `moveProjectTask` valida transiciones y gates de decision/policy,
     pero `exit.requires` no bloquea directamente la transicion. El roadmap 14
     cubre `policy_gates.require_human_approval` para target states, no la semantica
     local de `exit.requires`.
   - Riesgo: workflows parecen exigir aprobacion humana, pero un worker/adapter con
     permiso de move puede avanzar estados si no hay policy gate adicional.
   - Plan: `.agents/tech_debt_tasks/006-exit-requires-human-approve.md`.

7. `acceptance.json` y verify no son repo-scoped de forma nativa.
   - Evidencia: roadmap 05 cerro criterios estructurados y roadmap 15 cerro
     seleccion de repo por run, pero los criterios no declaran explicitamente repo,
     cwd o estrategia multi-repo. El verify del runner opera sobre el repo seleccionado.
   - Riesgo: tareas front/back/infra pueden aprobar con checks incompletos o en el
     repo equivocado.
   - Plan: `.agents/tech_debt_tasks/007-repo-scoped-acceptance.md`.

8. La seleccion por `task.metadata.repo` existe en runner pero no tiene persistencia
   clara en `tasks`.
   - Evidencia: `selectRunnerRepo` prioriza `task.metadata.runnerRepo/repo/repository`,
     pero el schema de `tasks` no tiene `metadata`. Hoy la via practica es
     `workflowConfig`/workflow/default.
   - Riesgo: routing por tarea queda fantasma y fuerza workflows artificiales cuando
     la decision correcta pertenece a la tarea.
   - Plan: `.agents/tech_debt_tasks/008-task-metadata-routing.md`.

9. La salida tecnica de clarify no define un contrato de alcance ejecutable.
   - Evidencia: `technical-clarifier` produce `tech-spec.md` y `acceptance.json`,
     pero no hay artifact tipado para repos afectados, componentes, owners, riesgos,
     comandos, no-go zones y estrategia de rollout.
   - Riesgo: implementadores humanos/agentes reciben prosa util pero no un contrato
     verificable para seleccionar repos, reviewers, checks y limites de cambio.
   - Plan: `.agents/tech_debt_tasks/009-technical-scope-contract.md`.

## Resueltas

- ~~El outbox tiene dead-letters invisibles~~ - resuelto. Los tres outboxes
  comparten `MAX_OUTBOX_ATTEMPTS` (`core/src/outboxIssues.ts`); los dead-letters
  se exponen via `GET /v1/projects/:id/outbox-issues` y se reintentan con
  `POST .../outbox-issues/:jobId/retry`, con surface en la pestana Memory de la
  UI. Ademas las claim queries reclaman jobs `running` huerfanos tras
  `OUTBOX_STALE_RUNNING_INTERVAL`. Ver decision #29.
- ~~Historia de despliegue del outbox-worker sin decidir~~ - resuelto. En
  produccion el `outbox-worker` es obligatorio (`AGENTBOARD_OUTBOX_POLL_MS=0` en
  el server, proceso dedicado `pnpm outbox-worker`); el server loguea su modo y
  advierte cuando el scheduler embebido esta apagado. Documentado en `README.md`
  y decision #30.
