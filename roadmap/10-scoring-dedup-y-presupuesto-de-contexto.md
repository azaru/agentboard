# 10 — Scoring, dedup y presupuesto de contexto

- **Fase:** 2
- **Prioridad:** P3
- **Estado:** todo
- **Baby steps:** [`10/`](./10/)

## Intencion

Entregar menos contexto y mejor contexto: ranking global, dedup y presupuesto por
perfil, con rastro de lo descartado.

## Arquitectura protegida

- Recorte antes del snapshot.
- Presupuesto en perfil, no global.
- Nada se descarta silenciosamente.

## Verify de la epica

- Orden determinista por relevancia.
- Duplicados colapsados.
- Snapshot coincide con `context.md`.
