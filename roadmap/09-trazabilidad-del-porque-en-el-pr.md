# 09 — Trazabilidad del porque en el PR

- **Fase:** 2
- **Prioridad:** P2
- **Estado:** todo
- **Baby steps:** [`09/`](./09/)

## Intencion

El PR debe citar la evidencia que el agente uso: ADRs, docs, decisiones y tareas
similares. Eso hace visible la memoria justo en revision.

## Arquitectura protegida

- Reusar `run_context_evidence_snapshots`.
- El adapter sigue DB-free.
- El PR cita metadata/enlaces, no contenido sensible completo.

## Verify de la epica

- PR incluye seccion de evidencia.
- Citas coinciden con snapshot del run.
- Adapter no consulta tablas core.
