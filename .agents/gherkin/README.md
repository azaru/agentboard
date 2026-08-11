# AgentBoard Gherkin catalog

Este catálogo documenta comportamiento observable actual, fronteras externas y
ausencias verificadas del Product Reset. Cada tarjeta es un archivo `.feature`
con exactamente una `Feature`; la tarjeta es la unidad estable de inventario.

El índice contiene cuatro ámbitos:

- `CP` (`control-plane/`): 6 tarjetas de superficie web, navegación, setup y
  feedback.
- `DM` (`domain/`): 9 tarjetas de policy de core, PostgreSQL, contratos y
  transporte Product Reset.
- `RT` (`runtime/`): 7 tarjetas de runner cliente y adapters de Jira,
  Confluence y GitHub.
- `GAP` (`gaps/`): 5 tarjetas de ausencias o hardening pendiente observables
  hoy.

## Product boundary

El producto tiene dos primitives:

- `CollaborativeEdit` coordina una conversación humano-agente para
  `business_refinement` o `technical_resolution` y publica un patch Jira
  aprobado.
- `Execution` actúa sobre un locator/snapshot Jira y el contexto de repositorios
  del proyecto para `implementation`. La expectativa de que el issue esté
  aprobado pertenece a la policy del producto, pero el backend actual todavía
  no verifica ni persiste ese vínculo; está documentado en `GAP-004`.

Jira es el único artefacto aprobado y el sistema de registro. AgentBoard
persiste únicamente coordinación, read models y el patch pendiente de
publicación; no es un segundo ticket, especificación ni almacén documental.
CollaborativeEdit conserva conversación/propuesta hasta la publicación; los
read models de Execution conservan estado y revisiones, mientras que las
entregas/resultados detallados siguen siendo un gap. Jira snapshot y el
contenido de Confluence seleccionado pueden fluir de forma efímera por el
claim del control plane hacia el runner como contexto read-through; no se
persisten como un artefacto aprobado paralelo ni como almacén de source.
El runner, clones locales, source code, credenciales Git/modelo y paths locales
permanecen en el host del cliente y no entran en payloads estructurados de
AgentBoard; los strings libres tienen las limitaciones de sanitización
documentadas en las tarjetas runtime.

## Status, phase and scope tags

El status principal se declara en el comentario `# Status:` y en el tag de la
`Feature`:

- `@implemented`: comportamiento vigente respaldado por código/tests.
- `@gap`: ausencia o limitación observable; no es una capacidad entregada.
- `@future`: comportamiento objetivo o hardening aún no entregado; se usa en
  una `Rule`/`Scenario` junto con `@gap` cuando la ausencia es explícita.

La fase es independiente del status:

- `@mvp`: walking skeleton y superficies MVP.
- `@phase_2`: Execution backend o hardening/UX posterior; no implica que esté
  implementado.

Un `@gap` o `@future` colocado delante de una `Rule` o `Scenario` limita solo
esa regla/escenario. Un `@implemented` explícito en una regla/escenario marca
comportamiento observado aunque la tarjeta catalogue una ausencia distinta;
ningún tag de detalle cambia el status principal de la tarjeta. No se propaga
automáticamente un gap a una tarjeta que también contiene comportamiento
implementado. `@boundary_simulated` identifica una frontera HTTP, runner o
provider comprobada con contratos, clientes o mocks, no una capacidad adicional
de la UI. Los tags de dominio (`@auth`, `@projects`, `@runner`, `@contracts`,
etc.) sirven para filtrar.

## Evidence and syntax

Cada Feature tiene metadata normalizada:

```gherkin
# Card: <CARD-ID> — stable title
# Status: @implemented
# Evidence:
# - packages/core/src/example.ts:10-20
@implemented @mvp
Feature: <CARD-ID> Stable title
  Background:
    Given ...
  Rule: ...
    Scenario: ...
      Given ...
      When ...
      Then ...
```

Las rutas de evidencia son archivos reales del grafo activo (`contracts`,
`core`, `server`, `api-client`, `web`, `runner` y adapters), y los rangos se
mantienen dentro del archivo citado. Los escenarios `@gap`/`@future` describen
la ausencia actual o el comportamiento objetivo explícitamente; nunca deben
leerse como éxito ya implementado.
