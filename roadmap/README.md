# Roadmap — Epicas y baby steps

Fecha: 2026-06-25

Este directorio conserva dos niveles:

- `roadmap/NN-nombre.md`: la tarea general original, con contexto estrategico.
- `roadmap/NN/MM.md`: baby steps ejecutables derivados de esa tarea general.

`NN` no representa una fase abstracta. Representa la tarea general original. Por
ejemplo, `roadmap/05-criterios-de-aceptacion-estructurados.md` es la epica madre
y `roadmap/05/00.md`, `roadmap/05/01.md`, etc. son sus pasos ejecutables.

## Regla de cierre

Una baby task solo se cierra cuando deja evidencia concreta: test, migracion,
endpoint, evento, fixture, documento actualizado, captura de UI o validacion
manual reproducible. Las epicas madre no se cierran directamente; se cierran sus
baby steps.

## Epicas madre

| # | Epica | Baby steps |
|---|---|---|
| 00 | [Congelar plumbing + honestidad](./00-freeze-plumbing-y-honestidad.md) | [00/](./00/) |
| 01 | [Metricas de producto](./01-metricas-de-producto.md) | [01/](./01/) |
| 02 | [Endurecer el runner](./02-endurecer-el-runner.md) | [02/](./02/) |
| 03 | [Verificacion en runner](./03-verificacion-en-runner.md) | [03/](./03/) |
| 04 | [Accion `artifact.verify` + gate](./04-accion-artifact-verify-y-gate.md) | [04/](./04/) |
| 05 | [Criterios de aceptacion estructurados](./05-criterios-de-aceptacion-estructurados.md) | [05/](./05/) |
| 06 | [Bucle de reparacion](./06-bucle-de-reparacion.md) | [06/](./06/) |
| 07 | [`decision.check` bloqueante](./07-decision-check-bloqueante.md) | [07/](./07/) |
| 08 | [Memoria semantica pgvector](./08-memoria-semantica-pgvector.md) | [08/](./08/) |
| 09 | [Trazabilidad del porque en el PR](./09-trazabilidad-del-porque-en-el-pr.md) | [09/](./09/) |
| 10 | [Scoring, dedup y presupuesto de contexto](./10-scoring-dedup-y-presupuesto-de-contexto.md) | [10/](./10/) |
| 11 | [Perfiles BYO-agent](./11-perfiles-byo-agent-de-referencia.md) | [11/](./11/) |
| 12 | [Routing y observabilidad por run](./12-routing-y-observabilidad-por-run.md) | [12/](./12/) |
| 13 | [Dashboards control plane](./13-dashboards-control-plane.md) | [13/](./13/) |
| 14 | [Policy gates](./14-policy-gates.md) | [14/](./14/) |
| 15 | [Multi-repo y RBAC/audit](./15-multi-repo-y-rbac-audit.md) | [15/](./15/) |

## Ruta critica

```text
00/00 -> 00/01
02/00 -> 02/01 -> 02/02
03/00 -> 03/01 -> 03/02 -> 03/03
05/00 -> 05/01 -> 05/02
04/00 -> 04/01 -> 04/02 -> 04/03
06/00 -> 06/01 -> 06/02
```

La ruta critica real es cerrar el bucle verify: runner robusto, contrato de
verificacion, criterios estructurados, gate transaccional y reparacion automatica.
El resto protege o empaqueta ese nucleo.

## Reglas arquitectonicas

- `Project` sigue siendo el limite canonico.
- El server HTTP no contiene producto.
- Los adapters siguen DB-free.
- El runner es el unico que ejecuta codigo de repo y toca git auth.
- Postgres sigue siendo fuente de verdad; pgvector es valido porque vive dentro de
  Postgres.
- No se construye agente de codegen propio.
- No se ensancha plumbing commodity sin decision explicita.
