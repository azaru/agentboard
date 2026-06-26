# 001 - Clarify resume con contexto estable y cacheable

## Problema

El resume de un `clarify` crea un run nuevo con `workflow_config.resume_from`,
pero el work item se recompone entero. El runner vuelve a renderizar
`.agentboard/context.md` mezclando bloques estables con datos variables (`Run`,
`Workflow config`, previous runs, comentarios nuevos, evidencia posiblemente
re-seleccionada).

Esto reduce cache hit en LLM justo donde el producto mas lo necesita: bucles
iterativos de preguntas cortas.

## Objetivo

Hacer que los resumes de clarificacion mantengan un prefijo estable y solo anadan
un delta pequeno. `resume_from` debe reutilizar la evidencia/snapshot anterior
salvo invalidacion explicita.

## Arquitectura propuesta

1. Introducir un concepto de `RunContextBundle` en core/application.
   - `stable`: task original, artifacts/context docs vigentes, decisiones/docs
     seleccionadas, repo summaries estables.
   - `thread`: pregunta activa, respuestas del thread, artifacts producidos.
   - `delta`: ultimo comentario o cambio desde el run previo.
2. Persistir o derivar `stableContextHash`.
   - Fuente primaria: `run_context_evidence_snapshots` del run `resume_from`.
   - Si las fuentes no cambiaron, reutilizar evidencia y documentacion del snapshot.
   - Si cambian `context_docs`, decisiones relevantes o docs sync, invalidar con
     hash nuevo y emitir evento `context.resume_cache_invalidated`.
3. Cambiar el render del runner para escribir archivos separados:
   - `.agentboard/context/stable.md`
   - `.agentboard/context/thread.md`
   - `.agentboard/context/delta.md`
   - `.agentboard/context.md` como manifest/compat layer que incluye rutas y hashes.
4. Mantener compatibilidad de comandos BYO: `AGENTBOARD_CONTEXT_FILE` sigue
   apuntando a `context.md`, pero el prompt recomendado consume stable/thread/delta.

## Cambios de codigo

- Core:
  - Extender `getRunWorkItem` para detectar `resume_from` y cargar snapshot anterior.
  - Crear helper puro de hash de fuentes estables.
  - Registrar eventos de reuse/invalidacion.
- API client DTO:
  - Anadir campos opcionales `contextBundle` sin romper `contextEvidence`.
- Runner:
  - Renderizar archivos particionados.
  - Evitar ids variables en el prefijo estable.

## Invariantes

- Postgres sigue siendo fuente de verdad.
- No se introduce cache externo.
- El snapshot usado para PR rationale sigue siendo el del run actual, pero puede
  marcar `reusedFromRunId`.
- Un resume nunca pierde comentarios nuevos.

## Tests esperados

- Unit de hash: mismo contexto estable + nuevo comentario conserva hash estable.
- Integration: run waiting -> comentario -> resume reutiliza snapshot anterior.
- Runner test: `stable.md` no contiene run id del resume ni `resume_from`.
- Evento emitido cuando se invalida por nuevo context doc.

## Riesgos

- Si se reutiliza evidencia demasiado agresivamente, el agente puede no ver docs
  nuevos. Mitigar con hash de versiones de context docs, decisions y docs sync.

## Definicion de hecho

- Dos resumes consecutivos con solo comentarios nuevos producen el mismo
  `stableContextHash`.
- El delta incluye exactamente la respuesta nueva.
- Los tests cubren cache reuse e invalidacion.
