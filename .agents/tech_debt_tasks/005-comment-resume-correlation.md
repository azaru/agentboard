# 005 - Correlacion robusta de comentarios que reanudan clarify

Estado: resuelta para 005a. 005b (`replyToken`) queda diferido.

Evidencia:
- `onCommentAdded` fue reemplazado por `maybeResumeClarificationFromComment`.
- `comments.ts` pasa `eventId`, `author`, `body` y `externalId` al dominio.
- Core bloquea autores automatizados y comentarios echo `[agentboard]` antes de
  inspeccionar runs.
- El resume solo nace si el ultimo run esta `waiting_on_human` y no existe ya un
  resume `pending`/`running` con `workflow_config.resume_from` igual al run en espera.
- El dedup key del resume se ata al run esperado, no al comentario:
  `${task.id}:${waitingRun.id}:${workflow}:resume`.
- `run.created` registra evidencia de correlacion: `resumeFrom`, `commentEventId`,
  `commentExternalId`, `commentAuthor` y `correlation`.
- Tests ejecutados: `npx tsc -p tsconfig.json --noEmit`,
  `npx vitest run packages/core/src/policy.test.ts`, `pnpm build`,
  `pnpm test:unit`. `npx vitest run packages/core/src/core.integration.test.ts`
  se ejecuto pero salto por falta de `DATABASE_URL`.

## Problema

`onCommentAdded` (`policy.ts:84`) reanuda si el ultimo run esta `waiting_on_human`,
sin validar autor, tipo de comentario, ni si responde a la pregunta activa. Ademas
el dedup es por `${task.id}:${commentEventId}:${workflow}`, asi que dos comentarios
distintos crean DOS runs de resume concurrentes sobre la misma task.

## Objetivo

Evitar resumes accidentales por ruido/bots/echo, y evitar resumes concurrentes.

## 005a - Politica de autor + un thread activo  [P2, sin dependencias]

Alto valor, bajo coste, NO depende del modelo de threads de 002.

1. Reemplazar `onCommentAdded` por `maybeResumeClarificationFromComment`.
2. Politica de autor:
   - NO resume si el autor es adapter/system/worker automatizado o si el comentario
     es echo `[agentboard]` (la logica de skip ya existe en Jira/GitHub).
   - Resume si el actor es humano, o un comentario de provider externo autorizado
     que no sea echo.
3. Concurrencia: garantizar un unico resume en vuelo por task.
   - Antes de crear el run, comprobar que no hay ya un run pendiente/activo de
     resume para esa task; si lo hay, no crear otro (o coalescer al siguiente).
4. Cada resume registra en el event payload la evidencia de correlacion (autor,
   por que se permitio).

### Tests
- Comentario de bot/adapter no reanuda.
- Comentario humano reanuda.
- Dos comentarios humanos seguidos NO crean dos runs concurrentes.
- Comentario duplicado (mismo external_id) no crea segundo run.

## 005b - replyToken explicito  [P4, diferido / fragil]

Solo si 005a + el thread de 008 no bastan. El `replyToken` como marcador
HTML/markdown en comentarios externos es fragil (Jira/GitHub pueden borrarlo, el
propio canal puede no soportarlo). Si se hace:
- `replyToken` opaco por pregunta, viaja en el comentario externo.
- Fallback por thread activo + autor humano cuando el canal borra el marker.
- `addComment`/`addExternalComment` aceptan metadata de correlacion y `question_id`.

## Invariantes

- Si no hay run `waiting_on_human` (o thread abierto, cuando exista 002), un
  comentario no crea run.
- Si el comentario es echo/bot, no crea run.
- Adapters siguen DB-free; usan runtime/ports.

## Definicion de hecho (005a)

- `onCommentAdded` deja de resumir por cualquier autor.
- No hay dos resumes concurrentes para la misma task.
- Cada resume tiene evidencia de correlacion en el event payload.
