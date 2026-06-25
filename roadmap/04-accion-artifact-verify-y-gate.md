# 04 — Accion `artifact.verify` + gate de estado

- **Fase:** 1
- **Prioridad:** P1
- **Estado:** done
- **Baby steps:** [`04/`](./04/)

## Intencion

Convertir el resultado de verify en un gate transaccional de dominio. Un run con
verify fallido no debe mover la task a review y debe dejar evidencia persistida
para reparacion.

## Arquitectura protegida

- El gate vive en core/application y es **autoritativo**: cualquier transicion
  gateada (incluido el `pull_request opened` -> `review` del modo atendido, #28)
  consulta el ultimo `verification` registrado. El pre-push del runner (epica 03)
  es defensa en profundidad, no la unica puerta (gap G1).
- El runner protege el PR externo; core protege el estado interno.
- Un fallo de verify no borra evidencia por rollback total.

## Modelo de confianza (gap G2)

El `verification` lo reporta el runner del cliente. Para que la epica 14 lo venda
como governance auditable hay que fijar la postura, no asumirla:

- Por defecto el runner es **infra de confianza de la misma org** (igual que un GH
  Actions self-hosted runner): el server registra `verification` como hecho
  atestado por esa identidad, con `reportedBy` (runner/identidad) en el evento.
- Lo que se persiste es auditable (quien, que comando, que checks, que exit code),
  no solo `passed: true`. El gate y el audit citan esa evidencia, no un booleano.
- Re-ejecucion server-side o atestacion criptografica quedan fuera de Fase 1; se
  registra como deuda si un piloto regulado lo exige.

## Verify de la epica

- `artifact.verify` falla con detalle y veta la transicion.
- El gate veta tambien la entrada a `review` por push atendido sin verify verde.
- `workflow.verify_passed/failed` (con `reportedBy`) alimenta metricas y audit.
- `workflow_action_runs` registra checks.

## Evidencia

- 04/04 cerrado: el webhook `pull_request opened` del adapter GitHub consulta el
  gate de verify antes de mover branches `agentboard/<taskKey>-<runId>` a review.

## Estado

done
