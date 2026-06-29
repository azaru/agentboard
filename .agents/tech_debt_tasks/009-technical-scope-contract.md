# 009 - Contrato tecnico de alcance para salida de clarify  [P3, capstone]

Estado: resuelto el 2026-06-29.

> Secuencia del cluster multi-repo: **007 -> 009 -> 011 -> 012**.
> 009 es el contrato del que cuelgan 012 (que repos inspeccionar) y 011 (acceptance
> por repo). No implementar 011 antes que 009: hoy 011 declararia `repo` por criterio
> sin nadie que lo produzca.

## Problema

`technical-clarifier` produce `tech-spec.md` y `acceptance.json`. Eso es util,
pero falta un artifact tipado que declare alcance ejecutable: repos afectados,
componentes, owners, riesgos, no-go zones, comandos y estrategia de rollout.

## Objetivo

Convertir la salida tecnica de clarify en un contrato consumible por runner,
UI, reviewer y agentes posteriores.

## Arquitectura propuesta

1. Nuevo artifact requerido en `clarify-technical`:
   - `technical-scope.json`
2. Schema versionado:
   - `schemaVersion`
   - `affectedRepos[]`: `{ repo, reason, confidence }`
   - `components[]`: `{ repo, pathGlob, type }`
   - `owners[]`/`reviewers[]`
   - `risks[]`
   - `noGoZones[]`
   - `verificationPlan[]` con referencias a criterios acceptance.
   - `implementationNotes`
3. Core valida schema en `artifact.validate`.
4. Runner usa `technical-scope.json` para:
   - seleccionar repo cuando no haya metadata explicita.
   - enriquecer `context.md`.
   - advertir si el agente modifica repo/path fuera de alcance.
5. UI muestra alcance antes de mover a `ready-to-develop`.

## Cambios de codigo

- Nuevo modulo `technicalScope.ts`.
- Template `software-team`: requerir artifact.
- Perfil `technical-clarifier`: prompt actualizado.
- Runner: optional policy `scopeGuard` para avisar/fallar fuera de alcance.

## Invariantes

- `tech-spec.md` sigue siendo lectura humana.
- `technical-scope.json` es contrato maquina.
- No se introduce rules engine generico.

## Tests esperados

- Artifact invalido bloquea cierre de clarify tecnico.
- Scope con repo inexistente falla si hay `repos[]` conocidos.
- Runner advierte/falla al modificar path fuera de scope.

## Definicion de hecho

- Una task lista para desarrollar tiene spec humana, acceptance verificable y
  alcance tecnico estructurado.

## Evidencia de cierre

- `technical-scope.json` es requerido por el template `software-team` en
  `clarify-technical` junto a `tech-spec.md` y `acceptance.json`.
- `packages/core/src/technicalScope.ts` define el schema versionado y
  `workflowActionEngine` lo valida dentro de `artifact.validate`, incluyendo refs a
  criterios de `acceptance.json`.
- `technical-clarifier` y `agentboard init --template software-team` documentan el
  contrato esperado.
- El runner consume `technical-scope.json` desde context docs, lo usa para repo
  selection con reason `technical_scope`, lo expone en contexto/env/run metadata y
  aplica `scopeGuard` warn/fail sobre componentes y no-go zones.
- La UI de tareas muestra repos/componentes del alcance adjuntado antes de que la
  tarea avance a desarrollo.
- Decision #45 fija que esto es contrato maquina, no rules engine generico.

## Verificacion

```sh
npx tsc -p tsconfig.json --noEmit
npx vitest run packages/runner/src/technicalScope.test.ts packages/runner/src/config.test.ts packages/runner/src/run.test.ts packages/core/src/technicalScope.test.ts packages/core/src/application/workflowActionEngine.test.ts packages/core/src/config.test.ts packages/core/src/agentProfiles.test.ts
npx vitest run packages/server/src/publicDashboard.test.ts
pnpm build
pnpm test:unit
npx vitest run packages/core/src/core.integration.test.ts packages/server/src/server.integration.test.ts
```

La comprobacion de integracion queda skippeada sin `DATABASE_URL`.
