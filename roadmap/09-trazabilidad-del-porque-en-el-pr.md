# 09 — Trazabilidad del porque en el PR

- **Fase:** 2
- **Prioridad:** P2
- **Estado:** done
- **Baby steps:** [`09/`](./09/)

## Intencion

El PR debe citar la evidencia que el agente uso: ADRs, docs, decisiones y tareas
similares. Eso hace visible la memoria justo en revision.

## Arquitectura protegida

- Reusar `run_context_evidence_snapshots`.
- El adapter sigue DB-free.
- **Es una decision de residencia, no de formato.** Para el ICP regulado, escribir
  metadata de ADRs/decisiones en un PR (incluso GHE) es egress de datos. El nivel
  de detalle es una policy configurable por proyecto: `off` / `links-only` /
  `summary`; el truncado es la implementacion, no la garantia. Default conservador.

## Verify de la epica

- PR incluye seccion de evidencia cuando `rationaleLevel` es `links-only` o `summary`.
- Citas coinciden con snapshot del run: `enqueuePrOpenJobs` carga
  `run_context_evidence_snapshots` y lo pasa como dato al planner.
- Adapter no consulta tablas core: GitHub PRs recibe `evidence` en el input del capability.

## Estado

done
