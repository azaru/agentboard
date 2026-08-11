# Coverage index

Este índice reúne seis matrices source-to-behavior más un índice en
`coverage/README.md` para la auditoría Gherkin,
contrastadas con el estado actual de las fuentes el 2026-08-11. El contenido
se mantiene manualmente y no se afirma que haya sido generado automáticamente
ni que dependa de un hash de HEAD.

## Matrices

- [HTTP, API-client and UI](http-and-ui.md): 27 superficies públicas de API,
  static/UI, 25 métodos de producto del `AgentBoardApiClient` más los dos
  métodos públicos de transporte (`raw()` y `request()`).
- [Core and persistence](core-and-persistence.md): barrels y exports de core,
  domain/application, PostgreSQL UoW y repositorios raw, migración, guard de
  base de tests, constraints, transacciones, read models y Execution.
- [Runtime and providers](runtime-and-providers.md): runner customer-owned,
  CLI/daemon, proceso hijo, pairing/config, leases, outbox worker, adapter-kit,
  Jira, Confluence, GitHub y composición server.
- [Tests](tests.md): 49 archivos fuente de tests, 228 casos expandidos y la
  distinción entre evidencia de test, evidencia de código y seams de soporte.
- [Contracts and SQL](contracts-and-sql.md): 10 módulos de contratos, 102
  declaraciones de schemas, 6 refinements, 9 enums, 6 unions, 13 tablas
  Product Reset más `schema_migrations` (14 tablas persistentes).
- [Entrypoints and environment](entrypoints-and-environment.md): 24 scripts,
  18 nombres de entorno, 10 barrels, 8 main entries y 6 subpath exports.

## Denominadores y superficies autoritativas

La cobertura no se infiere del título de una tarjeta: cada fila señala un
escenario literal y evidencia con ruta/rango. Las superficies autoritativas
son:

- rutas HTTP, auth, parsers, serialización, static delivery, UI y el transporte
  tipado del api-client;
- core/domain/application, auth/API keys, proyectos, credentials cifradas,
  conversación, propuestas, approval, idempotencia, optimistic concurrency,
  UoW frente a helpers raw, leases, fencing, retry/dead-letter, read models y
  el worker outbox;
- contratos Zod/wire, refinements, defaults y enums frente a tablas, índices,
  FK, cascades, restricts, checks y defaults SQL;
- runner/CLI/adapters, paths y source locales, child stdin/cwd, pairing,
  verificación Git, resultados tipados, Jira patch/link, Confluence
  read-through, GitHub identity y los entrypoints operativos;
- walking skeleton, tests unitarios, tests de composición y suites de
  integración. Una referencia a un test se marca como test-backed solo cuando
  el test realmente ejerce la conducta; una referencia de código-only no se
  convierte en evidencia de test por citar un archivo de pruebas.

## Método de auditoría

Se aplicaron cuatro recorridos complementarios:

1. Source-first: exports y consumidores reales, siguiendo
   contracts → core/application/domain/infra → server composition/routes/worker
   → api-client → web/runner → adapters.
2. Test-first: inventario de archivos, declaraciones y casos expandidos, con
   títulos de Scenario literales y separación de suites omitidas por entorno.
3. Schema/SQL-first: schemas, refinements, unions, enums, null/omit semantics,
   tablas, constraints, FK/cascade, defaults e invariantes canónicos frente a
   la permisividad de helpers raw.
4. Entrypoint/environment-first: scripts, barrels, main entries, variables de
   entorno, orden de startup/shutdown y límites de I/O operativo.

Los detalles privados sin efecto independiente (por ejemplo orden de
parámetros SQL, mappers internos o constructores de error ya representados por
su boundary) quedan en exclusiones justificadas de la matriz correspondiente.
Las tarjetas distinguen `implemented`, `boundary-scoped`, `observed-gap`,
`future-target` y `excluded`; esas etiquetas describen evidencia, no deseos.

## Regla de completitud

La auditoría está completa cuando:

1. `catalog.md` contiene exactamente 42 IDs únicos: CP 9, DM 14, RT 10 y
   GAP 9, con enlaces que resuelven a los 42 archivos `.feature`;
2. cada Feature tiene exactamente un Feature y un Background, al menos una
   Rule y un Scenario, y cada Scenario tiene Given/When/Then;
3. cada export o superficie observable queda enlazado a una tarjeta y un
   Scenario literal, o aparece como exclusión dev-only con razón técnica;
4. los gaps distinguen conducta actual de objetivo futuro mediante tags y
   lenguaje explícito, sin convertir bugs actuales en happy paths;
5. cada referencia de evidencia mantiene archivo y rango existentes, y los
   enlaces Markdown de las seis matrices y del índice resuelven.

Un Scenario `@gap` o `@future` es una frontera observada o una capacidad
objetivo, nunca una afirmación de entrega. Execution backend puede estar
`@implemented @phase_2` aunque UI, verification, approval provenance y result
read model sigan siendo gaps separados.
