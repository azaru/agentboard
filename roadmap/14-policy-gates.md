# 14 — Policy gates

- **Fase:** 4
- **Prioridad:** P4
- **Estado:** todo
- **Baby steps:** [`14/`](./14/)

## Intencion

Componer gates existentes en garantias enterprise: no llegar a done sin verify
verde y aprobacion humana, con auditabilidad.

## Arquitectura protegida

- Componer primitivas existentes.
- Enforcement en core/application.
- No merge fisico desde AgentBoard.

## Verify de la epica

- Policy bloquea sin verify/aprobacion.
- Permite con evidencias.
- Cada decision queda auditada.
