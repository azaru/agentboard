# 15 — Multi-repo y RBAC/audit

- **Fase:** 4
- **Prioridad:** P4
- **Estado:** done
- **Baby steps:** [`15/`](./15/)

## Intencion

Desbloquear pilotos enterprise: multi-repo en runner, RBAC fino y audit exportable
guiados por checklist real.

## Arquitectura protegida

- Git auth sigue en runner.
- Audit es proyeccion del event log.
- RBAC se profundiza, no se reescribe.

## Verify de la epica

- Tarea opera sobre repo correcto: `15.00`-`15.02` done.
- Export de audit contiene actor/accion/target/resultado: `15.05` done.
- Checklist del piloto queda cubierto: `15.03`-`15.04` done.

## Estado

done
