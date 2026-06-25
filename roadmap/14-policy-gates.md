# 14 — Policy gates

- **Fase:** 4
- **Prioridad:** P4
- **Estado:** done
- **Baby steps:** [`14/`](./14/)

## Intencion

Componer gates existentes en garantias enterprise: no llegar a done sin verify
verde y aprobacion humana, con auditabilidad.

## Arquitectura protegida

- Componer primitivas existentes.
- Enforcement en core/application.
- No merge fisico desde AgentBoard.

## Verify de la epica

- Policy bloquea sin verify/aprobacion: `policyGates.test.ts` cubre
  `missing_green_verify`, `latest_verify_failed` y `missing_human_approval`.
- Permite con evidencias: ultimo `workflow.verify_passed` + actor humano permite llegar al
  target.
- Cada decision queda auditada: `moveProjectTask` emite `policy.allowed` o
  `policy.blocked` antes de mutar estado.

## Estado

done
