# 02 — Endurecer el runner

- **Fase:** 0
- **Prioridad:** P0
- **Estado:** done
- **Baby steps:** [`02/`](./02/)

## Intencion

Hacer que el runner sea una base fiable antes de ejecutar comandos adicionales de
verify: timeouts, cancelacion, kill del arbol de procesos, salida acotada y
limpieza consistente.

## Arquitectura protegida

- El runner controla ciclo de vida local.
- El lease controla propiedad server-side.
- Limites CPU/memoria son responsabilidad del entorno del cliente.

## Verify de la epica

- Un comando colgado termina por timeout.
- SIGTERM cancela hijos sin huerfanos.
- Salida masiva queda truncada sin agotar memoria.

## Estado

done
