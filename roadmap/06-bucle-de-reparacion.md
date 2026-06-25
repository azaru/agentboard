# 06 — Bucle de reparacion automatico

- **Fase:** 1
- **Prioridad:** P1
- **Estado:** done
- **Baby steps:** [`06/`](./06/)

## Intencion

Si verify falla, abrir automaticamente un run de reparacion con el fallo como
contexto y con tope de intentos. Verify sin repair no cierra el bucle.

## Arquitectura protegida

- Reparacion es un run normal creado por `createPendingRun`.
- No existe `repair_jobs`.
- El dedup evita duplicados y el max attempts evita loops infinitos.

## Verify de la epica

- Un fallo crea un unico repair run.
- El repair ve logs/checks fallidos.
- Tras N fallos se detiene y espera humano.

## Estado

done
