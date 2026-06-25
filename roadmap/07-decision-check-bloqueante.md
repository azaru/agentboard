# 07 — `decision.check` bloqueante

- **Fase:** 1
- **Prioridad:** P2
- **Estado:** todo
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
