# 001 - Identidad de transicion confiable (cerrar C1)  [P0]

Estado: resuelta.

Evidencia:
- `/v1/projects/:id/tasks/:key/move` usa siempre `getAuth(req).name` como actor.
- El API client ya no envia `actor` en el body de `move`.
- Claim/release/done por HTTP separan `worker` operativo del actor autenticado de
  auditoria.
- Tests ejecutados: `npx tsc -p tsconfig.json --noEmit`,
  `npx vitest run packages/api-client/src/client.test.ts`.
- Test de regresion DB anadido en `packages/server/src/server.integration.test.ts`
  (se salta cuando no hay `DATABASE_URL`).

## Problema

`move` acepta `actor` desde el body de la peticion:
`packages/server/src/http/routes/projectTasks.ts:128`
```
const actor = typeof b.actor === 'string' ? b.actor : getAuth(req).name;
```
Cualquiera con permiso `projects:tasks:move` (incluido el rol `adapter`,
`http/auth.ts:35`) puede declarar el `actor` que quiera. Consecuencias:
- Toda aprobacion humana por nombre de actor (plan 004) es spoofable.
- El audit export (#39 proyecta `actor`) es NO confiable.
- `policy_gates.require_human_approval` (#37), que "considera aprobacion humana al
  actor no automatizado de la transicion", se puede burlar.

Es el cimiento de governance: hay que cerrarlo antes de construir gates encima.

## Objetivo

Que la identidad que decide una transicion (y la que queda en el audit) sea el
principal autenticado, no texto libre del cliente.

## Arquitectura propuesta

1. La identidad autoritativa de cualquier mutacion gated es `getAuth(req)`
   (nombre + rol). El campo `actor` del body deja de ser identidad:
   - Opcion A (preferida): eliminar `b.actor` del contrato de `move`; el actor es
     siempre `getAuth(req).name` y el rol viaja a core.
   - Opcion B: permitir `b.actor` solo como etiqueta libre informativa
     (p.ej. "on behalf of"), NUNCA como base de decisiones de gate ni como el
     `actor` canonico del evento de audit.
2. Propagar `{ principalName, role }` desde la ruta hasta `moveProjectTask` /
   `doMoveTask`, para que 006 y los policy gates decidan por rol autenticado.
3. Auditar siempre con el principal autenticado; si se conserva `b.actor` como
   etiqueta, guardarlo en un campo separado (`onBehalfOf`), no en `actor`.
4. Revisar el resto de rutas que aceptan `actor`/`worker`/`source` del body
   (claim, release, done, runs.post, comments.post) y aplicar el mismo principio:
   las decisiones de dominio/audit usan el principal autenticado; los campos del
   body son etiquetas, no identidad.

## Cambios de codigo

- `packages/server/src/http/routes/projectTasks.ts` y rutas hermanas: dejar de usar
  `b.actor` como identidad.
- `packages/core/src/application/taskOperations.ts` + `tasks.ts`: aceptar
  `{ principalName, role }` y usarlo para gates y eventos.
- `packages/core/src/application/projectAudit.ts`: el `actor` proyectado proviene de
  identidad autenticada.
- Tests: un caller con rol `adapter` no puede falsear `actor=alice` para cruzar un
  gate; el audit refleja el principal real.

## Invariantes

- Server HTTP sigue autenticando/parsing; la decision de gate vive en core.
- No se confia en strings del body para identidad ni para governance.

## Definicion de hecho

- El `actor` de un evento de transicion es el principal autenticado, no el body.
- Plan 006 puede clasificar humano/automatizado de forma no spoofable.
</content>
