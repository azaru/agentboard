# 03 — Verificacion en el runner

- **Fase:** 1
- **Prioridad:** P1
- **Estado:** done (headless 03/00–03/03; 03/04 verify atendido via CLI se agrupa con la epica 16)
- **Baby steps:** [`03/`](./03/)

## Intencion

Ejecutar verify donde vive el codigo: el runner. Si verify falla, no se reporta
`head` y no se abre PR. Si pasa, el flujo commit/push/PR sigue igual.

El runner tiene dos formas (headless y CLI atendido, `roadmap.md` §0b). Verify se
reporta via `finishRun` en **ambas**: el headless gatea el push; el atendido
ejecuta `agentboard verify` antes del git del dev y reporta el mismo
`verification`. El gate de dominio (epica 04) es server-side, asi que cubre
tambien el push atendido (gap G1 del README). El runner reporta hechos; el server
decide politica.

## Arquitectura protegida

- El server no ejecuta codigo.
- El runner reporta hechos, no politica.
- La apertura de PR sigue siendo efecto outbox del adapter.
- El mismo contrato `verification` sirve a runner headless y a CLI atendido.

## Verify de la epica

- Verify fallido reporta resultado estructurado y no abre PR.
- Verify verde reporta `head`.
- Workflow sin verify conserva comportamiento.

## Estado

done
