# 13 — Dashboards del control plane

- **Fase:** 4
- **Prioridad:** P4
- **Estado:** done
- **Baby steps:** [`13/`](./13/)

## Intencion

Mostrar el estado del SDLC con estado: tareas, runs, verify, dead-letters,
metricas y coste/agente. Es presentacion de control plane, no BI generico.

## Arquitectura protegida

- UI consume endpoints/SSE.
- Agregados viven en application layer.
- Project scoping y RBAC obligatorios.

## Verify de la epica

- Vista en tiempo real por proyecto.
- No hay dominio en front/handlers.
- Dead-letters y verify failures son visibles.

## Estado

done
