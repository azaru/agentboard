# 04 — Accion `artifact.verify` + gate de estado

- **Fase:** 1
- **Prioridad:** P1
- **Estado:** todo
- **Baby steps:** [`04/`](./04/)

## Intencion

Convertir el resultado de verify en un gate transaccional de dominio. Un run con
verify fallido no debe mover la task a review y debe dejar evidencia persistida
para reparacion.

## Arquitectura protegida

- El gate vive en core/application.
- El runner protege el PR externo; core protege el estado interno.
- Un fallo de verify no borra evidencia por rollback total.

## Verify de la epica

- `artifact.verify` falla con detalle y veta la transicion.
- `workflow.verify_passed/failed` alimenta metricas.
- `workflow_action_runs` registra checks.
