# AgentBoard Gherkin catalogue

Este directorio es un inventario source-to-Gherkin del comportamiento observable
del Product Reset. La unidad estable es una tarjeta: cada archivo .feature
contiene exactamente una Feature, su Background, reglas y escenarios
respaldados por código o tests. La auditoría no se genera automáticamente:
cada afirmación se deriva de una lectura de las fuentes, consumidores,
migraciones y pruebas del repositorio.

Base de auditoría: c122e75 (docs(gherkin): tighten runtime boundary wording),
2026-08-11. El commit de integración posterior queda registrado en la historia
Git y no convierte este documento en una salida generada.

## Inventario

El catálogo contiene exactamente 38 tarjetas:

- 8 CP en control-plane/: rutas web, navegación, setup, static delivery,
  health, API y feedback.
- 13 DM en domain/: auth, proyectos, integraciones, CollaborativeEdit,
  conversación, propuesta, Jira/outbox, jobs, Execution, contratos, API keys,
  migraciones, persistencia y worker outbox.
- 9 RT en runtime/: pairing/config, repositorios locales, procesos y leases,
  Jira, Confluence, GitHub, privacidad, CLI/daemon y adapter-kit.
- 8 GAP en gaps/: capacidades ausentes o hardening que el código actual
  todavía no entrega.

El índice completo, con ID, título, status, phase, scope y enlace real, está en
[catalog.md](catalog.md).

## Product boundary

AgentBoard tiene dos primitives:

- CollaborativeEdit coordina una conversación humano-agente para
  business_refinement o technical_resolution y publica un patch Jira
  aprobado.
- Execution actúa sobre un issue Jira y el contexto de repositorios del
  proyecto; la primera etapa es implementation. El backend actual puede crear
  y ejecutar la sesión, pero no comprueba ni persiste por sí solo la
  provenance de aprobación del issue. Esa diferencia aparece en DM-008,
  GAP-001 y GAP-004.

Jira es el único artefacto aprobado y el sistema de registro. AgentBoard
persiste coordinación, conversación de CollaborativeEdit, read models y patch
pendiente de publicación; no es un segundo ticket, especificación ni almacén
de source. Execution conserva estado y revisiones metadata-only: sus
deliveries, resultados detallados, verificación y vínculo durable con una
aprobación son gaps explícitos.

El runner es customer-owned. El modelo, credenciales Git/provider, código
fuente, checkout y paths locales permanecen en el host del cliente. Jira
snapshot y el contenido Confluence seleccionado pueden viajar de forma
efímera como contexto read-through del claim hacia el runner, pero no se
persisten como artefacto aprobado paralelo. Los payloads estructurados no
contienen paths/source; las tarjetas documentan separadamente que strings
libres de preguntas, rationale y errores no tienen sanitización universal.

## Status, phase, scope y fronteras observadas

El status principal se declara en el comentario # Status: y en el tag de la
Feature:

- @implemented: comportamiento vigente respaldado por código o test.
- @gap: ausencia o limitación observable; no es una capacidad entregada.

La fase es independiente:

- @mvp: superficie MVP/walking skeleton.
- @phase_2: backend Execution, runtime hardening o UX posterior; no implica
  implementación.

Los tags colocados delante de una Rule o Scenario califican solo ese
subárbol. @future describe comportamiento objetivo que todavía no existe;
@implemented en una regla de una tarjeta gap identifica un seam actual
implementado. Así, una tarjeta implementada no se vuelve globalmente gap por
contener una frontera parcial, y un escenario futuro nunca se lee como happy
path vigente. @boundary_simulated indica que una frontera provider/process/HTTP
está comprobada mediante contrato, mock o test de composición, no que exista
una capacidad adicional de UI.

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

Las rutas y rangos de # Evidence se mantienen contra archivos reales del
grafo activo: packages/contracts, core, server, api-client, web, runner y
adapters. Una tarjeta no introduce un comportamiento por título: cada
escenario debe señalar la conducta vigente, una ausencia actual o un objetivo
futuro explícito.

## Matrices source-to-behavior

Las tres matrices agrupan superficies repetitivas y explican por qué detalles
privados sin efecto independiente no aparecen como filas:

- [coverage/http-and-ui.md](coverage/http-and-ui.md): las 27 rutas API,
  static delivery, 25 métodos públicos del AgentBoardApiClient y las
  superficies web.
- [coverage/runtime-and-providers.md](coverage/runtime-and-providers.md):
  runner barrel/CLI/daemon, server runtime, outbox, adapter-kit y adapters
  Jira/Confluence/GitHub.
- [coverage/core-and-persistence.md](coverage/core-and-persistence.md):
  barrels y exports de core, domain/application, todos los repositorios PG,
  migración, constraints, transacciones, read models y límites raw/UoW.
- [coverage/README.md](coverage/README.md): metodología común, regla de
  completitud y el mapa de las tres matrices.

Las matrices no contienen tokens de plantilla de inventario: cada fila apunta a una
tarjeta y escenario concretos o describe una exclusión dev-only justificada.
