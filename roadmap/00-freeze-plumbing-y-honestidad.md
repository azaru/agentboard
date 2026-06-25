# 00 — Congelar plumbing + honestidad de capacidades

- **Fase:** 0
- **Prioridad:** P0
- **Estado:** done
- **Baby steps:** [`00/`](./00/)

## Intencion

Parar la inversion en plumbing commodity y limpiar capacidades falsas. Outbox,
sync, mirror y apertura de PR ya son suficientes para el MVP; seguir puliendolos
distrae del producto real. El stub `managed` promete ejecucion que no existe y debe
eliminarse o marcarse como no soportada de forma inequivoca.

## Arquitectura protegida

- Postgres sigue siendo fuente de verdad.
- No se introducen colas genericas ni engines externos sin decision explicita.
- El runner del cliente, no el control plane, mantiene la ejecucion y git auth.

## Verify de la epica

- `.agents/decisions.md` contiene freeze de plumbing e ICP beachhead.
- No quedan referencias activas a `managed` como capacidad soportada.
- README documenta el freeze.
- Typecheck y tests relevantes pasan.

## Estado

done
