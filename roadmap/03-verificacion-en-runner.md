# 03 — Verificacion en el runner

- **Fase:** 1
- **Prioridad:** P1
- **Estado:** todo
- **Baby steps:** [`03/`](./03/)

## Intencion

Ejecutar verify donde vive el codigo: el runner. Si verify falla, no se reporta
`head` y no se abre PR. Si pasa, el flujo commit/push/PR sigue igual.

## Arquitectura protegida

- El server no ejecuta codigo.
- El runner reporta hechos, no politica.
- La apertura de PR sigue siendo efecto outbox del adapter.

## Verify de la epica

- Verify fallido reporta resultado estructurado y no abre PR.
- Verify verde reporta `head`.
- Workflow sin verify conserva comportamiento.
