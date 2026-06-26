# 003 - Correlacion robusta de comentarios que reanudan clarify

## Problema

`onCommentAdded` reanuda si el ultimo run esta `waiting_on_human`. No valida que
el comentario responda a la pregunta activa ni que venga de un actor aceptable.

## Objetivo

Evitar resumes accidentales por ruido, bots, comentarios espejados o comentarios
sobre otro asunto.

## Arquitectura propuesta

1. Depender del modelo de threads de `002`.
2. Anadir un `replyToken` opaco por pregunta.
   - Puede viajar en comentarios externos como marker HTML/markdown discreto.
   - Para canales sin marker, se acepta fallback por thread activo + autor humano.
3. Introducir politica de autor:
   - No resume si `author` es adapter/system/worker automatizado.
   - Resume si actor es humano o si el comentario viene de provider externo
     autorizado y no es echo marker.
4. Deduplicacion reforzada:
   - Mantener `external_id` actual.
   - Anadir `question_id` al comentario enlazado para no cerrar dos veces.

## Cambios de codigo

- `addComment` acepta metadata opcional de correlacion.
- `addExternalComment` puede pasar provider, external id y marker detectado.
- `onCommentAdded` se reemplaza por `maybeResumeClarificationFromComment`.
- Jira/GitHub mantienen skip de `[agentboard]`, pero anaden parse de marker si
  existe.

## Invariantes

- Si no hay thread abierto, un comentario no crea run.
- Si hay thread abierto pero el comentario es echo/bot, no crea run.
- Si el canal externo borra markers, sigue existiendo fallback manual via API.

## Tests esperados

- Comentario de bot no reanuda.
- Comentario con `replyToken` correcto reanuda.
- Comentario duplicado no crea segundo run.
- Comentario en task con latest run waiting pero sin question activa no reanuda.

## Definicion de hecho

- `onCommentAdded` deja de depender solo del latest run.
- Cada resume tiene evidencia de correlacion en event payload.
