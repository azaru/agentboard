# AgentBoard Gherkin catalogue

Este directorio es un inventario source-to-Gherkin del comportamiento observable
del Product Reset. La unidad estable es una tarjeta: cada archivo `.feature`
contiene exactamente una Feature, su Background, reglas y escenarios respaldados
por código o tests. La auditoría se mantiene manualmente; no se afirma que haya
sido generada automáticamente.

Auditoría contrastada con el estado actual de las fuentes el 2026-08-11. No se
usa un hash de HEAD como parte de la trazabilidad, porque el catálogo describe el
estado de las fuentes que se revisó en esa fecha.

## Inventario

El catálogo contiene exactamente 42 tarjetas:

- 9 CP en `control-plane/`: auth, navegación, setup, repositorios, workspace,
  transporte, API, static delivery y superficies legacy no montadas.
- 14 DM en `domain/`: auth, proyectos, integraciones, CollaborativeEdit,
  conversación, propuesta, Jira/outbox, jobs, Execution, contratos, API keys,
  migraciones, persistencia, worker outbox y límites contract/SQL.
- 10 RT en `runtime/`: pairing/config, contexto local, procesos/leases, Jira,
  Confluence, GitHub, privacidad, CLI/daemon, adapter-kit y entrypoints.
- 9 GAP en `gaps/`: capacidades ausentes o hardening que el código actual
  todavía no entrega.

El índice completo, con ID, título, status, phase, scope y enlace real, está en
[catalog.md](catalog.md).

## Product boundary

AgentBoard tiene dos primitives:

- CollaborativeEdit coordina una conversación humano-agente para
  `business_refinement` o `technical_resolution` y publica un patch Jira
  aprobado.
- Execution actúa sobre un issue Jira y el contexto de repositorios del
  proyecto; la primera etapa es `implementation`. El backend actual puede crear
  y ejecutar la sesión, pero no comprueba ni persiste por sí solo la provenance
  de aprobación del issue. Esa diferencia aparece en DM-008, GAP-001 y GAP-004.

Jira es el único artefacto aprobado y el sistema de registro. AgentBoard
persiste coordinación, conversación de CollaborativeEdit, read models y patch
pendiente de publicación; no es un segundo ticket, especificación ni almacén de
source. Execution conserva estado y revisiones metadata-only: sus deliveries,
resultados detallados, verificación y vínculo durable con una aprobación son
gaps explícitos.

El runner es customer-owned. El modelo, credenciales Git/provider, código
fuente, checkout y paths locales permanecen en el host del cliente. Jira
snapshot y el contenido Confluence seleccionado pueden viajar de forma efímera
como contexto read-through del claim hacia el runner, pero no se persisten como
artefacto aprobado paralelo. Los payloads estructurados no contienen
paths/source; las tarjetas documentan separadamente que strings libres de
preguntas, rationale y errores no tienen sanitización universal.

La configuración de `ProjectIntegration.config` es JSON arbitrario y el read
model actual la devuelve intacta; solo las columnas de credenciales dedicadas
se cifran y redactan según el flujo vigente. DM-009, RT-007 y GAP-009 mantienen
esa frontera explícita: no se interpreta un config genérico como safe-by-default.

## Status, phase, scope y fronteras observadas

El status principal se declara en el comentario `# Status:` y en el tag de la
Feature:

- `@implemented`: comportamiento vigente respaldado por código o test.
- `@gap`: ausencia o limitación observable; no es una capacidad entregada.

La fase es independiente:

- `@mvp`: superficie MVP/walking skeleton.
- `@phase_2`: backend Execution, runtime hardening o UX posterior; no implica
  implementación.

`@future` describe comportamiento objetivo que todavía no existe. Los tags
colocados delante de una Rule o Scenario califican solo ese subárbol: pueden
marcar una frontera `@gap @future` dentro de una tarjeta implementada, o un seam
actual `@implemented` dentro de una tarjeta gap. Los tags de hijos no se heredan
automáticamente ni cambian el status principal. `@boundary_simulated` indica que
una frontera provider/process/HTTP está comprobada mediante contrato, mock o
test de composición, no que exista una capacidad adicional de UI.

La configuración del runner tampoco se describe como plenamente strict: la
implementación actual valida tipos y algunos límites, pero conserva entradas
permisivas para números positivos, argumentos y tokens; RT-001, RT-008 y GAP-009
separan esos seams actuales del hardening futuro.

## Evidence y sintaxis

Cada Feature usa metadata normalizada:

    # Card: CARD-ID — stable title
    # Status: @implemented
    # Evidence:
    # - packages/core/src/auth.ts:1-10
    @implemented @mvp
    Feature: CARD-ID Stable title
      Background:
        Given ...
      Rule: ...
        Scenario: ...
          Given ...
          When ...
          Then ...

Las rutas y rangos de `# Evidence` se mantienen contra archivos reales del
grafo activo: contracts, core, server, api-client, web, runner y adapters.
También se distingue evidencia de test, evidencia de código y seams de
composición: citar un test no convierte automáticamente una pantalla o una
integración live en comportamiento probado. Una tarjeta no introduce un
comportamiento por título; cada escenario señala la conducta vigente, una
ausencia actual o un objetivo futuro explícito.

## Matrices source-to-behavior

Hay seis matrices más un índice en `coverage/README.md`; las matrices agrupan superficies repetitivas y explican por qué detalles
privados sin efecto independiente no aparecen como filas:

- [coverage/http-and-ui.md](coverage/http-and-ui.md): 27 rutas API, static/UI,
  25 métodos de producto del `AgentBoardApiClient` más `raw()`/`request()`.
- [coverage/core-and-persistence.md](coverage/core-and-persistence.md):
  core/domain/application, todos los repositorios PG, migraciones, constraints,
  transacciones, read models y límites raw/UoW.
- [coverage/runtime-and-providers.md](coverage/runtime-and-providers.md):
  runner, CLI/daemon customer-owned, outbox, server runtime, adapter-kit y
  adapters Jira/Confluence/GitHub.
- [coverage/tests.md](coverage/tests.md): 49 archivos de tests y 228 casos
  expandidos, distinguiendo evidencia de test de evidencia de código.
- [coverage/contracts-and-sql.md](coverage/contracts-and-sql.md): 102
  declaraciones de schemas en 10 módulos, 6 refinements, 9 enums, 6 unions,
  13 tablas Product Reset más `schema_migrations` (14 tablas persistentes).
- [coverage/entrypoints-and-environment.md](coverage/entrypoints-and-environment.md):
  24 scripts, 18 nombres de entorno y los barrels/main/subpath entrypoints
  revisados.
- [coverage/README.md](coverage/README.md): metodología común, denominadores,
  regla de completitud e índice de las seis matrices.

Las matrices no contienen tokens de plantilla de inventario: cada fila apunta a
una tarjeta y escenario concretos o describe una exclusión dev-only justificada.
