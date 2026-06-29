# 004 - Enforcement real de `exit.requires: human_approve`  [P1, depende de C1/001]

Estado: resuelta.

Evidencia:
- `doMoveTask` y `completeProjectTask` llaman `evaluateExitRequirementsForTransition`
  antes de mutar `tasks.state`.
- `human_approve` decide por `TransitionPrincipal { name, role }`; HTTP propaga
  `getAuth(req)` y no usa `actor`/`source` del body.
- Adapters e identidades automatizadas quedan bloqueadas y emiten
  `exit.requirement_blocked`; aprobaciones validas emiten `exit.requirement_allowed`.
- Checklist dejo de ser decorativo: se proyecta desde `checklist.item_checked` y
  hay ruta/CLI/API client para marcar items.
- Tests ejecutados: `npx tsc -p tsconfig.json --noEmit`,
  `npx vitest run packages/core/src/tasks.test.ts packages/api-client/src/client.test.ts packages/cli/src/commands/attended-json.test.ts`.

## Problema

El workflow modela `exit.requires: human_approve`, pero `doMoveTask` (`tasks.ts:409`)
valida transiciones, `decision.check` y policy gates, y NUNCA lee
`state.exit.requires`. El config solo emite un warning si `exit.requires` esta sin
`exit.to` (`config.ts:414`). El checklist el template lo declara "advisory in MVP".

## Dependencia dura: C1 (plan 001)

El mecanismo correcto NO puede basarse en `source=attended-cli` (lo pone el cliente,
es spoofable) ni en el `actor` del body (C1: `projectTasks.ts:128` acepta
`b.actor`). Hay que cerrar 001 primero: atar la identidad de la transicion al
principal autenticado (`getAuth(req)`), no a texto libre del cliente.

## Objetivo

Hacer que `exit.requires` sea una regla transaccional del dominio, atada a identidad
autenticada.

## Arquitectura propuesta

1. En `doMoveTask`, antes de mutar estado, evaluar `state.exit.requires` del estado
   de origen.
2. Para `human_approve`:
   - Decidir por el PRINCIPAL/ROL autenticado de la peticion, no por `actor` libre
     ni por `source`. Un principal automatizado (rol `adapter`, o worker marcado
     como daemon) bloquea; un principal humano (rol con identidad de persona)
     permite.
   - Excluir el rol `adapter` de las transiciones con gate `human_approve`.
3. Para checklist:
   - Dejar de ser texto advisory. Persistir estado de checklist por task (proyeccion
     de eventos `checklist.item_checked`) y exigir todos marcados antes de salir, o
     eliminar el checklist del contrato.
4. Emitir eventos: `exit.requirement_allowed` / `exit.requirement_blocked` con el
   principal y la razon.
5. `policy_gates` (#37) sigue siendo composicion enterprise adicional, no sustituto.

## Cambios de codigo

- Core: helper `evaluateExitRequirements`; integracion en `doMoveTask` y
  `completeProjectTask`.
- Auth/context: propagar el principal/rol autenticado hasta `moveProjectTask`
  (depende de 001, que ya deja de confiar en `b.actor`).
- Tests: business clarify no avanza por principal automatizado; avanza por humano;
  adapter bloqueado; checklist incompleta bloquea.

## Invariantes

- Server HTTP sigue sin reglas de producto; la decision vive en core/application.
- La clasificacion humano/automatizado se hace por identidad autenticada, no por
  nombre libre ni `source` auto-declarado.
- Back-compat no importa: proyecto no esta en produccion.

## Definicion de hecho

- `exit.requires` deja de ser decorativo.
- Un adapter/worker automatizado no puede cruzar un gate `human_approve`.
- Los eventos de audit explican quien (principal) aprobo y por que.
