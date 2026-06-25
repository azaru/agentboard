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
| 16 | [Skill CLI atendido + adopcion](./16-skill-cli-atendido-y-adopcion.md) | [16/](./16/) |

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

## Grafo de dependencias entre epicas

La "ruta critica" de arriba simplifica. Las dependencias reales cruzan epicas
(extraidas de los campos `Depende de` de cada baby step). Este es el DAG macro y
es la fuente de verdad de orden; no debe tener ciclos ni referencias colgantes.

```text
02 ─▶ 03 ─▶ 04 ─▶ 06            (spine verify: runner → contrato → gate → repair)
01 ─▶ 04   (01/01 → 04/03)      la 4ª metrica "verify verde" se enciende en 04/03
03,05 ─▶ 11 ─▶ 12 ─▶ 13         (BYO-agent → routing/usage → dashboards)
01 ─▶ 12,13                     (metricas alimentan routing y dashboards)
04,07 ─▶ 14 ─▶ 15               (gates compuestos → policy → audit/multi-repo)
02 ─▶ 15   (02/03 → 15/00)
01 ─▶ 08 ─▶ 10                  (eval set → embeddings → scoring/dedup)
03,04 ─▶ 16 ─▶ (B1)            (land motion: verify atendido + adopcion → expand)
01 ─▶ 16   (01/01,01/02 → 16/03,16/04)
```

Aristas cross-epica explicitas (no romper sin actualizar este grafo):
`03/00←02/01` · `04/00←03/00` · `04/03←01/01` · `05/03←03/00` · `06/00←04/03` ·
`04/04←03/04` · `08/00←01/01` · `10/00←08/04` · `11/00←03/00,05/00` ·
`12/00←11/03` · `12/02←01/00` · `12/04←01/02` · `13/00←01/02,12/04` ·
`14/00←04/03,07/03` · `15/00←02/03` · `15/05←14/03` · `16/00←03/04` ·
`16/01←04/04` · `16/03←01/01` · `16/04←01/02`.

## Gaps abiertos (decisiones de producto, no de ejecucion)

Tres huecos estrategicos que el roadmap debe cerrar con decision explicita antes
de declarar la Fase 1 "completa". Estan referenciados desde las epicas afectadas.

- **G1 — Verify en modo atendido (CLI land motion).** El bucle verify (03/04) se
  diseno sobre el runner headless dueno de git (#28). Pero el motion de *land*
  (`roadmap.md` §0b/§5c) es el CLI atendido, donde el dev hace su git y el webhook
  `pull_request opened` mueve a `review` — **saltandose el gate**. El gate de
  dominio (epica 04) debe vivir en la transicion server-side, no solo como
  pre-push del runner, para que aplique a ambas formas del runner. Ver `04/`.
- **G2 — Modelo de confianza del verify para governance.** El gate de la epica 14
  confia en un `verification` reportado por el runner del cliente. Para el ICP
  regulado eso no es governance auditable salvo que se defina la postura
  (runner confiable por ser misma org / re-ejecucion / atestacion). Ver `04/`,`14/`.
- **G3 — Land motion (cerrado por la epica 16).** El CLI atendido es la motion de
  entrada (B1) y ya existe `templates/skills/agentboard/`. La epica
  [16](./16-skill-cli-atendido-y-adopcion.md) lo endurece (verify atendido, errores
  accionables, salida estable) e instrumenta su adopcion como proyeccion del event
  log para hacer B1 verificable.

## Reglas arquitectonicas

- `Project` sigue siendo el limite canonico.
- El server HTTP no contiene producto.
- Los adapters siguen DB-free.
- El runner es el unico que ejecuta codigo de repo y toca git auth.
- Postgres sigue siendo fuente de verdad; pgvector es valido porque vive dentro de
  Postgres.
- No se construye agente de codegen propio.
- No se ensancha plumbing commodity sin decision explicita.
