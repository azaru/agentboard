# AgentBoard Decision Log

Fecha: 2026-08-11

Este archivo local guarda decisiones vigentes para no reabrirlas.

## Product Reset — 2026-08-10

Las decisiones de esta seccion definen el modelo canonico vigente del Product Reset.
No se mantienen requisitos de compatibilidad con decisiones anteriores.

R1. Jira es el sistema de registro y el unico artefacto aprobado.
    AgentBoard no conserva copias aprobadas de tickets, specs, `acceptance.json`,
    ContextDocs ni documentos propios. Una sesion colaborativa mantiene solamente el
    patch pendiente hasta publicarlo y despues registra la nueva revision/hash de Jira.

R2. El producto tiene dos primitivos.
    `CollaborativeEdit` coordina una conversacion humano-agente y publica un patch Jira
    aprobado. Sus primeras configuraciones son `business_refinement` y
    `technical_resolution`. `Execution` actua sobre el ticket Jira aprobado y sus
    repositorios; su primera configuracion es `implementation`.

R3. Los agentes pertenecen al cliente.
    AgentBoard es exclusivamente el control plane. Un runner project-scoped y
    capability-scoped, instalado por el cliente, reclama jobs y ejecuta comandos locales.
    Las credenciales del modelo/agente y el codigo fuente no se entregan al control plane.

R4. La conversacion vive en AgentBoard, no en comentarios de Jira.
    Jira recibe un unico enlace estable al workspace de la sesion. Las preguntas y
    respuestas se guardan como turns estructurados en AgentBoard. Al aprobar, la UI
    muestra el diff y AgentBoard actualiza Jira mediante un outbox retryable.

R5. El contexto de codigo es multi-repo desde el primer MVP.
    GitHub aporta catalogo e identidad de repositorios. El runner mapea N identidades
    GitHub a clones locales y los inspecciona. La restriccion single-repo anterior solo
    puede reaparecer como limite explicito de una futura entrega/PR, nunca como limite
    del contexto de refinamiento.

R6. Confluence es una fuente externa read-only.
    El MVP puede leer espacios/paginas seleccionados para preparar contexto, pero no
    publica una memoria paralela, no actua como CMS y no convierte AgentBoard en fuente
    de verdad documental.

R7. Todo patch Jira usa concurrencia optimista.
    La propuesta queda ligada a una revision/hash base. La aprobacion vuelve a leer Jira;
    cualquier drift produce un conflicto visible y nunca un overwrite silencioso.

R8. Jobs y efectos externos son durables y fenced.
    Los agent jobs usan lease, owner/fencing token y completion compare-and-set. Las
    escrituras Jira usan un outbox generico con idempotency key. `skipped` o credenciales
    ausentes no se registran como exito.

R9. El reset no mantiene compatibilidad.
    No se crean APIs `/v2`, packages `*-v2`, aliases, feature flags ni modelos duales.
    Se reutilizan clientes, normalizadores y primitivas probadas, no la orquestacion
    anterior. Git conserva la historia del producto anterior.

R10. El primer gate es un walking skeleton completo.
    Un ticket Jira espejo crea una sesion business, publica un link, un runner fake
    reclama el job, pregunta, recibe respuesta, propone un patch, un humano aprueba y el
    outbox actualiza Jira exactamente una vez. Contratos, aplicacion, Postgres, leasing,
    HTTP y el port Jira deben participar en la prueba.

## Deuda activa

- No hay deuda arquitectonica activa: el walking skeleton de R10 esta implementado y validado.
- El hardening continuo debe conservar leasing/fencing, concurrencia optimista e idempotencia del outbox Jira en todo el grafo activo.

## Gates esperados

- Los cambios transversales deben conservar la cobertura del walking skeleton R10: CollaborativeEdit/Execution, runner del cliente, patch aprobado y actualizacion idempotente de Jira mediante el outbox dedicado, con participacion de contracts, core/PostgreSQL, HTTP y adapters.
- Las comprobaciones deben abarcar el grafo tipado activo: web y api-client, runner del cliente, adapters de Jira/Confluence/GitHub PRs, server y worker dedicado del outbox, contracts y core sobre PostgreSQL.
- Ejecutar:

```sh
pnpm build
pnpm --filter @agentboard/web build
pnpm test:unit
pnpm db:migrate
pnpm test:integration
node scripts/render-architecture.mjs --check
git diff --check
```

La migracion se ejecuta solamente contra una base de datos de prueba.
