# 12 — Routing y observabilidad por run

- **Fase:** 3
- **Prioridad:** P3
- **Estado:** done
- **Baby steps:** [`12/`](./12/)

## Intencion

Elegir agentes segun capacidad/tipo de tarea y observar coste, tokens y latencia
por run cuando el agente lo reporte.

## Arquitectura protegida

- Routing declarativo, no rules engine.
- Coste/tokens vienen del agente BYO.
- Reusar `run.output` y event log.

## Verify de la epica

- Bug y feature pueden elegir perfiles distintos.
- Usage fluye a metricas.
- Sin usage reportado, el sistema no rompe.

## Estado

done
