# 01 — Metricas de calidad de producto

- **Fase:** 0
- **Prioridad:** P0
- **Estado:** done
- **Baby steps:** [`01/`](./01/)

## Intencion

Medir si AgentBoard mejora la calidad del output: runs que llegan a PR abierto
confirmado (`pr.opened`, no solo `pr.open_queued`), PRs con verify verde,
reaperturas y tiempo clarify-to-PR. Sin estas metricas, la tesis de verify y
memoria no se puede demostrar.

## Arquitectura protegida

- El event log project-scoped es la fuente de verdad.
- Las metricas son proyecciones de lectura en application layer.
- La UI consume endpoints; no calcula dominio.

## Verify de la epica

- `GET /v1/projects/:id/metrics` devuelve las cuatro metricas.
- Cada metrica tiene fixture determinista.
- El endpoint degrada a `null` cuando aun no existe la senal.

## Estado

done
