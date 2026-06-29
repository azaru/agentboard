# 006 - Clarify resume con contexto estable y cacheable

Estado: resuelta para 006a. 006b (particion stable/thread/delta) queda diferido.

Evidencia:
- `context.md` se renderiza con titulo/descripcion, context docs y context evidence
  antes de conversacion, runs previos y metadata volatil.
- La metadata volatil tambien se escribe en `.agentboard/run.json`; `context.md`
  sigue siendo `AGENTBOARD_CONTEXT_FILE`.
- `stableContextHash` ignora comentarios y `workflow_config.resume_from`, pero
  incluye task estable, context docs, source keys, decision areas, workflow config
  estable, agent profile y estado de docs/decisiones/sync.
- `getRunWorkItem` reutiliza evidencia/documentacion del snapshot previo cuando
  `resume_from` apunta a un run con el mismo `stableContextHash`, y crea snapshot
  del run actual con `reusedFromRunId`.
- Si el snapshot previo falta o el hash cambia, se emite
  `context.resume_cache_invalidated` y se hace gather/select normal.
- Tests ejecutados: `npx tsc -p tsconfig.json --noEmit`,
  `npx vitest run packages/core/src/runContextStableHash.test.ts packages/core/src/application/runUseCases.test.ts packages/runner/src/run.test.ts packages/core/src/core.integration.test.ts`,
  `pnpm build`, `pnpm test:unit`. Revalidado contra Docker Postgres con
  `DATABASE_URL=postgres://agentboard:agentboard@localhost:5433/agentboard`:
  `packages/core/src/core.integration.test.ts` pasa y cubre reuse e invalidacion
  real; `clarification_thread_id` se trata como metadata volatil igual que
  `resume_from` para no invalidar el hash estable.

## Problema

El resume de un `clarify` crea un run nuevo con `workflow_config.resume_from`, pero
el work item se recompone entero y el runner re-renderiza `.agentboard/context.md`
poniendo los bloques VOLATILES primero (`run.ts:165-176`: `Run: <id>`,
`Workflow config: <json>`, `Agent profile: <json>`) ANTES de los docs estables, e
invalida el prefijo. Ademas el resume re-selecciona evidencia via
`selectContextEvidence` (#36), que puede cambiar entre resumes y emite eventos de
descarte.

## Matiz importante (alcance real del beneficio)

AgentBoard es BYO-agent: el cache de prompt lo gestiona el agente del cliente
(Claude Code/Codex), no AgentBoard, que solo escribe el archivo. Por tanto:
- Lo CONTROLABLE y barato: orden estable del archivo + reuso del snapshot de
  evidencia en resume. Esto es 006a y es donde esta casi todo el valor.
- La particion `stable/thread/delta` + `RunContextBundle` + hashes + DTO + eventos
  nuevos (006b) es aparato pesado para un beneficio que depende de como lea el
  archivo un agente externo. Se difiere hasta tener evidencia de que 006a no basta.

## 006a - Reordenar + reuse de snapshot  [P2, barato]

### Objetivo
Maximizar el prefijo estable sin tablas ni DTOs nuevos.

### Cambios
1. Runner: reordenar `context.md` -> primero `# titulo`, descripcion, context docs y
   evidence (estable); al final una seccion "Run metadata" con run id / workflow
   config / agent profile (volatil). Idealmente la metadata volatil va a un archivo
   aparte (`.agentboard/run.json`) que el prompt recomendado no ancla.
2. Core: en `getRunWorkItem`, si hay `resume_from` y las fuentes estables no
   cambiaron (context_docs, decisiones, docs sync), REUTILIZAR la evidencia del
   `run_context_evidence_snapshots` del run anterior en vez de re-seleccionar.
   El snapshot del run actual marca `reusedFromRunId`.
3. Helper puro de hash de fuentes estables para decidir reuse vs invalidacion;
   emitir `context.resume_cache_invalidated` cuando cambia.

### Tests
- Unit de hash: mismo contexto estable + nuevo comentario -> mismo hash.
- Integration: waiting -> comentario -> resume reutiliza snapshot anterior.
- Runner: la metadata volatil no precede a los docs estables en `context.md`.
- Evento emitido cuando cambia un context doc.

## 006b - Particion stable/thread/delta  [P4, diferido]

Solo si 006a demuestra ser insuficiente con un agente real:
- `RunContextBundle` (stable/thread/delta) en core/application.
- Archivos `.agentboard/context/{stable,thread,delta}.md` + `context.md` como
  manifest/compat con rutas y hashes.
- Campo opcional `contextBundle` en el DTO sin romper `contextEvidence`.
- `AGENTBOARD_CONTEXT_FILE` sigue apuntando a `context.md`.

## Invariantes

- Postgres sigue siendo fuente de verdad; sin cache externo.
- El snapshot usado para PR rationale sigue siendo el del run actual (puede marcar
  `reusedFromRunId`).
- Un resume nunca pierde comentarios nuevos.
- Si se reutiliza evidencia, el hash de versiones de docs/decisiones/sync garantiza
  que docs nuevos invalidan el reuse (no se sirve contexto viejo).

## Definicion de hecho (006a)

- En `context.md` los docs estables preceden a la metadata volatil.
- Dos resumes con solo comentarios nuevos producen el mismo `stableContextHash` y
  reutilizan el snapshot anterior.
- Los tests cubren reuse e invalidacion.
