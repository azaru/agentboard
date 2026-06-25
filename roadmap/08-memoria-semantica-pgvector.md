# 08 — Memoria semantica (pgvector + embeddings BYO)

- **Fase:** 2
- **Prioridad:** P2
- **Estado:** done
- **Baby steps:** [`08/`](./08/)

## Intencion

Pasar de `ILIKE` a retrieval semantico manteniendo Postgres como fuente de verdad.
La memoria de proyecto es el moat durable; embeddings la vuelven util con
sinonimos, parafrasis e idiomas distintos.

## Arquitectura protegida

- pgvector vive en Postgres.
- Proveedor de embeddings BYO/self-hosteable.
- Fallback a `ILIKE` obligatorio.
- La indexacion es el primer efecto async tras el freeze (#1): enqueue
  transaccional (#14) y, por ser el 4º tipo de job, dispara la evaluacion de
  job-lib Postgres-native que la epica 00 dejo planteada. Ver `08/03`.

## Verify de la epica

- Semantico supera baseline en set interno reproducible:
  `semanticMemoryEvaluation.test.ts` fija lexical recall@1 = 0.5 y semantic recall@1 = 1.0
  (+0.5).
- Sin proveedor, fallback funciona: `searchDocumentation` y `findSimilarTasks` caen a
  busqueda lexical cuando no hay provider o cuando el provider falla.
- No aparece vector store externo: pgvector vive en `019_semantic_memory_pgvector.sql`.

## Estado

done
