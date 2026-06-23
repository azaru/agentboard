# AgentBoard Decision Log

Fecha: 2026-06-23

Este archivo local guarda decisiones vigentes para no reabrirlas.

## Decisiones Firmes

1. `Project` es el limite canonico de producto.
   Seguridad, integraciones, ejecucion, perfiles de agente, contexto, documentacion y tareas cuelgan de project.

2. `Board` no es contrato publico.
   No hay usuarios externos ni despliegues con un contrato board-first anterior. No se depreca board-first: se corta del contrato.

3. No existe modo CLI board-first.
   El CLI operativo exige `--project` o `AGENTBOARD_PROJECT`. No hay `--board`, `AGENTBOARD_BOARD`, modo board-first ni rutas alternativas.

4. La API publica de tareas es project-scoped.
   Las rutas validas son `/v1/projects/:id/tasks...`. No montar `/v1/boards...`, `/v1/tasks?board=...`, `/v1/tasks/:key...` ni `/v1/queues/:state/next` como contrato publico.

5. `api-client` es dueno del contrato operativo.
   CLI y runner consumen `packages/api-client`. El cliente tipado solo expone operaciones project-scoped para tareas; no debe reintroducir endpoints board-scoped.

6. Runner exige `task.projectId`.
   Un run sin `task.projectId` es un dato incompleto y debe fallar de forma explicita. No hay claim/release generico por key.

7. Los DTOs publicos no exponen `board`.
   Respuestas project-scoped y work-items usan `projectId`/project identity. `boardId` no es identidad de producto.

8. Postgres sigue siendo la fuente de verdad y la cola inicial.
   No introducir Redis, Kafka ni otro broker mientras `FOR UPDATE SKIP LOCKED`, outbox tables y jobs retryable cubran el volumen.

9. La creacion de runs tiene una sola puerta.
   Todo run pendiente debe pasar por `createPendingRun`; no se aceptan inserts directos a `runs` fuera de ese camino.

10. El servidor HTTP no contiene producto.
    Fastify autentica, parsea, serializa y hace wiring. Las reglas transaccionales viven en `core/src/application` o servicios equivalentes, no en route handlers.

11. Los adapters no son duenos del dominio.
    Adapters traducen payloads externos, verifican firmas cuando aplica y llaman capabilities/runtimes. No deben consultar tablas core ni mutar tasks/comments/runs/documentation directamente.

12. Los adapter ports deben ser DB-free.
    Capabilities como comment mirror, artifact publish, context gather, sync y webhooks consumen runtimes/ports, no conexiones `db`.

13. Webhooks separan transporte de aplicacion.
    `WebhookCapability` expone `method`, `path` y `handle` sobre request/response neutrales. El server monta rutas y construye `WebhookRuntime`; adapters no registran Fastify.

14. Publicar artifacts y espejar comentarios usa outbox.
    Efectos externos que pueden fallar despues del commit se encolan y se procesan con jobs retryable.

15. Outbox tiene entrypoint de worker dedicado.
    `pnpm outbox-worker` ejecuta publish/comment mirror fuera del proceso HTTP usando `AGENTBOARD_OUTBOX_POLL_MS`. El scheduler interno del server queda para desarrollo o despliegues simples.

16. Los adapters separan cliente provider de capability orchestration.
    Jira, GitHub PRs y Confluence concentran `fetch`, auth headers, paginacion y formas HTTP externas en `src/client.ts`. `src/index.ts` declara capabilities, mapea payloads a comandos de AgentBoard y orquesta runtimes.

17. Gestionar proyectos, integraciones, perfiles, decisiones y documentacion es application layer.
    Las rutas HTTP conservan auth/parseo/presentacion y delegan los casos de uso a `core/src/application`.

18. `.agents/decisions.md` es memoria local viva.
    Si una decision cambia, se actualiza este archivo local. No conservar terminos que induzcan a mantener contratos inexistentes.

19. La superficie de contrato publico no nombra `board`.
    DTOs (`api-client`), respuestas HTTP (incluido `/v1/events`), flags de CLI y el cliente tipado no exponen `boardId`/`BoardSummary` ni identidad de board. Cualquier alcance project-scoped que el server necesite resolver (run -> project) se obtiene via funciones de `core` (`getRunProjectScope`); los helpers de auth y los route handlers no embeben SQL sobre tablas core.

20. Project es dueno de su workflow y su key allocation.
    `project_workflow (project_id, config, config_yaml, next_task_seq)` es el almacen canonico de la definicion de workflow y la secuencia de keys. `tasks` y `events` referencian `project_id` directamente. `boards` ya no existe: la migracion 013 elimino la tabla y las columnas `board_id`. Ningun codigo de producto referencia board.

21. El dominio es project-scoped end-to-end.
    `appendEvent` recibe `projectId`; `tasks.project_id`/`events.project_id` son la identidad; la unicidad de external work-items es `(project_id, external_provider, external_id)`. `getProjectWorkflow`/`applyProjectConfig` son las operaciones canonicas de workflow. Los context-sources del DSL usan `project.docs`/`project.decisions`; no hay aliases `board.*`.

22. Las task keys son locales al project.
    La unicidad de `tasks.key` es `(project_id, key)` y las nuevas keys se asignan desde `project_workflow.next_task_seq` como strings decimales cortos (`"1"`, `"2"`, ...). Las rutas y operaciones publicas usan siempre `{ projectId, taskKey }`; las keys antiguas con prefijo siguen siendo datos validos, pero no se generan nuevas keys con slug.

23. Ninguna API de task concreta opera solo con `taskKey`.
    Cualquier API publica o interna que lea, mueva, reclame, libere, complete, comente, adjunte contexto o cree runs para una task concreta usa scope de project (`ProjectTaskRef { projectId, taskKey }` o ruta `/v1/projects/:id/tasks/:key...`). `listRuns` y `listEvents` exigen `projectId` cuando filtran por `taskKey`.

24. Confluence Memory V2 usa jerarquia editorial explicita.
    La publicacion en Confluence no usa `publish.parentId` ni fallback generico. Cada proyecto configura padres explicitos en `publish.parents`: `operatingModel`, `businessDocs`, `runbooks`, `engineering` y `decisions`. ADR index y paginas ADR se publican bajo `publish.parents.decisions`; artifacts/specs tecnicos generados se publican bajo `publish.parents.engineering`. Si falta el parent requerido para una publicacion, se falla con `ValidationError`; no se publica en raiz ni en otro parent.

25. La capability `catalog` lista opciones seleccionables sin conocer keys.
    Complementa a `discover` (que valida/enriquece config ya conocida). `CatalogCapability.listCatalog({ resource, params, credentials })` devuelve `{ resource, options: [{ value, label, detail }] }`. Recursos vigentes: Jira `projects`; Confluence `spaces` y `pages` (parents). Igual que el resto de adapters (decision #16), el `fetch`/paginacion vive en `src/client.ts` y `src/index.ts` declara la capability y mapea payloads. La aplicacion entra por `listProjectIntegrationCatalog` (core) y la ruta `POST /v1/projects/:id/integrations/catalog` (permiso `projects:integrations:discover`). El `baseUrl` se normaliza con `normalizeAtlassianBaseUrl` antes de cualquier request.

26. Borrar un project cascada a todo lo que cuelga de el.
    `deleteProject` ejecuta `DELETE FROM projects` y la migracion `016` garantiza `on delete cascade` desde `projects` hacia `tasks` y desde `tasks` hacia `runs`/`context_docs`/`comments`, mas FK con cascade en `events.project_id`. La ruta `DELETE /v1/projects/:id` (permiso `projects:delete`, solo `admin`) es la unica puerta; la UI exige confirmacion explicita antes de invocarla.

27. El wizard de Setup es el unico onboarding guiado y no tiene API propia.
    El flujo `Project -> Integrations -> Connect -> Review -> Activate` reutiliza endpoints project-scoped existentes (`POST /v1/projects`, `/integrations/catalog`, `/integrations/discover`, `/integrations`, `/integrations/:id/sync`); no se crea ninguna ruta `onboarding`. Reglas de UX que el wizard debe preservar: el paso Connect se renderiza incrementalmente para no perder lo tecleado al alternar proveedores o navegar atras; discovery y activacion bloquean los botones mientras corren; la pantalla de Activate se muestra como resumen antes de saltar a Tasks/Memory; los pasos completados son navegables hacia atras salvo despues de activar.

## Deuda Activa

- Extraer normalizers puros por evento si Jira/GitHub crecen mas; los clientes HTTP provider ya estan separados.
- Definir en despliegue si el scheduler interno queda solo para desarrollo y `outbox-worker` es obligatorio en produccion.

## Gates Esperados

```sh
npx tsc -p tsconfig.json --noEmit
npx tsc -b --pretty false
pnpm test:unit
pnpm test
```
