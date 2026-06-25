# 05 — Criterios de aceptacion estructurados

- **Fase:** 1
- **Prioridad:** P1
- **Estado:** done
- **Baby steps:** [`05/`](./05/)

## Intencion

Hacer que clarify produzca `acceptance.json` versionado, verificable y consumido
por build/verify. La prosa deja de ser el unico contrato de la spec.

## Arquitectura protegida

- Los criterios son artifacts/context docs, no tabla nueva.
- AgentBoard define esquema; el agente BYO produce contenido.
- Criterios manuales se registran sin bloquear automaticamente.

## Verify de la epica

- `acceptance.json` valida contra schema.
- Build recibe el artifact como contexto.
- Verify reporta checks por criterio.

## Estado

done
