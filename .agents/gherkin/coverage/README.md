# Coverage index

Este índice reúne las tres matrices source-to-behavior de la auditoría
Gherkin, contrastadas con el estado actual de las fuentes el 2026-08-11. El
contenido es mantenido manualmente y no se afirma que haya sido generado
automáticamente.

## Matrices

- [HTTP, API-client and UI](http-and-ui.md): 27 superficies públicas de API,
  entrega static/UI, 25 métodos de producto del AgentBoardApiClient más los
  dos métodos públicos heredados del transporte (`raw()` y `request()`), y los
  flujos de navegación, setup, CollaborativeEdit y feedback.
- [Runtime and providers](runtime-and-providers.md): runner barrel, CLI y
  daemon customer-owned, proceso hijo, pairing/config, leases, outbox worker,
  adapter-kit, Jira, Confluence, GitHub y composición server.
- [Core and persistence](core-and-persistence.md): barrels y exports de core,
  domain/application, PostgreSQL UoW y repositorios raw, migración, guard de
  base de tests, constraints, transacciones, read models y Execution.

## Superficies autoritativas

La cobertura se organiza por consumidores reales, no por nombres de archivos:

- Las 27 rutas de API incluyen health, proyectos, integraciones,
  CollaborativeEdit, pairing/exchange, runners, repositories, jobs y
  Execution; la matriz distingue parser, auth, scope y errores normalizados.
- Static/UI cubre el redirect y fallback SPA, cache headers, traversal,
  startup de build, navegación, setup, workspace y ausencia de UI Execution.
- Los 25 métodos públicos de producto del api-client se enumeran
  individualmente, incluyendo serialización de filtros, 204 sin contenido y
  las operaciones de runner/job; `raw()` y `request()` se indexan aparte como
  los dos métodos públicos heredados del transporte.
- Core/domain/PG/migration/outbox cubre los dos primitives, auth/API keys,
  proyectos, credenciales cifradas, conversación, propuestas, approval,
  idempotencia, optimistic concurrency, UoW frente a helpers raw, leases,
  fencing, retry/dead-letter, SQL FK/check/cascade/restrict, migración
  idempotente y el worker outbox.
- Runner/CLI/adapters cubre el host customer-owned, paths/source en memoria
  local, child stdin/cwd, pairing, Git verification, resultados tipados,
  timeouts del child, Jira patch/link, Confluence read-through, GitHub
  identity y adapter-kit.

## Metodología y regla de completitud

Para cada export o superficie operativa se siguió el grafo de consumidores:
contracts → core/application/domain/infra → server composition/routes/worker →
api-client → web/runner → adapters y walking skeleton/integration tests.
Cada fila de matriz enlaza una tarjeta y uno o más escenarios concretos; cada
Feature mantiene # Evidence con ruta real y rango de líneas.

La auditoría está completa cuando:

1. cada una de las 38 tarjetas aparece una sola vez en catalog.md;
2. cada Feature tiene exactamente un Feature, un Background, al menos una Rule
   y un Scenario, y cada Scenario tiene Given/When/Then;
3. cada export observable queda enlazado a una tarjeta, o aparece en la
   sección de exclusiones con razón técnica (helper privado sin efecto propio
   o herramienta dev-only);
4. los gaps distinguen conducta actual de objetivo futuro mediante tags y
   lenguaje explícito, sin convertir bugs actuales en happy paths;
5. toda evidencia mantiene archivos y rangos existentes y todos los enlaces
   relativos resuelven dentro del repositorio.

Las tres matrices no contienen filas de plantilla ni referencias pendientes.
Un escenario @gap o @future es una frontera observada o una capacidad objetivo,
nunca una afirmación de entrega. Execution backend puede estar
@implemented @phase_2 aunque la UI, verification, approval provenance y
result read model sigan siendo gaps separados.
