# 07 — `decision.check` bloqueante

- **Fase:** 1
- **Prioridad:** P2
- **Estado:** done
- **Baby steps:** [`07/`](./07/)

## Intencion

Permitir que la memoria de decisiones bloquee una transicion cuando falta ADR
aceptado. La decision deja de ser documentacion pasiva y pasa a governance
ejecutable.

## Arquitectura protegida

- Opt-in por estado.
- Misma fuente que el warning actual.
- Enforcement en core/application.

## Verify de la epica

- Sin ADR aceptado, bloquea.
- Con ADR aceptado, avanza.
- Modo warning no cambia.

## Evidencia

- Contrato `decision.check.mode: warn|block` en `packages/core/src/config.ts`.
- Gate transaccional de salida de estado en `packages/core/src/tasks.ts`.
- Eventos `decision.check_warning` y `decision.check_blocked` con `from`, `to`
  y `missingAreas`.
- Tests: `npx vitest run packages/core/src/config.test.ts`.
- Tests de integracion escritos en `packages/core/src/core.integration.test.ts`
  para warn, block sin ADR, block con ADR y multiples areas; requieren
  `DATABASE_URL` y quedan skipped sin base local.

## Estado

done
