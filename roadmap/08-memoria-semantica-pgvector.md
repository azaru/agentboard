# 08 — Memoria semantica (pgvector + embeddings BYO)

- **Fase:** 2
- **Prioridad:** P2
- **Estado:** todo
- **Baby steps:** [`08/`](./08/)

## Intencion

Pasar de `ILIKE` a retrieval semantico manteniendo Postgres como fuente de verdad.
La memoria de proyecto es el moat durable; embeddings la vuelven util con
sinonimos, parafrasis e idiomas distintos.

## Arquitectura protegida

- pgvector vive en Postgres.
- Proveedor de embeddings BYO/self-hosteable.
- Fallback a `ILIKE` obligatorio.

## Verify de la epica

- Semantico supera baseline en set interno.
- Sin proveedor, fallback funciona.
- No aparece vector store externo.
