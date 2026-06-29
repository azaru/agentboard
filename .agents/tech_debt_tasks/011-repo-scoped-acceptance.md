# 011 - Acceptance y verify repo-scoped  [P4, depende de 007 y 009]

Estado: resuelto el 2026-06-29.

> No implementar antes que 009 (que declara los repos afectados) ni 007 (repo por
> task). Prematuro mientras no exista clarify multi-repo real: el acceptance
> mono-repo sobre el repo seleccionado es suficiente hoy.

## Problema

`acceptance.json` esta estructurado, pero no expresa de forma nativa en que repo
o cwd debe ejecutarse cada criterio. El runner ejecuta verify en el repo
seleccionado para el run.

## Objetivo

Permitir criterios de aceptacion multi-repo sin ambiguedad y con reporte de
checks por repo.

## Arquitectura propuesta

1. Versionar schema de acceptance a `schemaVersion: 2`.
2. Cada criterio puede declarar:
   - `repo`: key de `runner.yaml`.
   - `cwd`: ruta relativa dentro del repo.
   - `command`: para checks ejecutables.
   - `scope`: `repo`, `service`, `ui`, `infra`, etc.
3. Runner:
   - Agrupa criterios por repo.
   - Prepara worktree read-only/verify worktree por repo necesario.
   - Ejecuta comandos con cwd relativo validado.
   - Reporta `checks[].repo`, `checks[].cwd`, `checks[].command`.
4. Para tareas de implementacion mono-repo, default = repo seleccionado actual.

## Cambios de codigo

- `core/src/acceptance.ts`: schema v2 con compat v1.
- `runner/src/verify.ts`: resolver criterios por repo.
- `runner/src/config.ts`: exponer lookup de repos para verify.
- DTO `VerificationCheck`: anadir campos opcionales `repo`, `cwd`.

## Invariantes

- Criterios manuales siguen sin bloquear automaticamente.
- Un criterio no puede escapar del repo (`cwd` sin `..` efectivo).
- El server no ejecuta codigo; solo consume resultado.

## Tests esperados

- v1 sigue valido.
- v2 con repo inexistente falla de forma clara.
- Dos criterios en repos distintos reportan checks separados.
- Verify fallido en repo B bloquea el run aunque repo A pase.

## Definicion de hecho

- `acceptance.json` puede representar front/back/infra.
- Metricas y audit muestran repo por check.

## Evidencia de cierre

- `core/src/acceptance.ts` acepta v1 por compatibilidad y define v2 con
  `repo`/`cwd`/`scope` opcionales por criterio.
- `technical-clarifier`, `software-team.yaml`, `agentboard init` y docs BYO-agent
  producen ejemplos `acceptance.json` schemaVersion 2.
- `VerificationCheck` propaga `repo`, `cwd`, `command` y `scope` en core/api-client.
- Runner y CLI attended verify usan el parser canonico, pasan repo context, validan
  repo keys y bloquean `cwd` que escape del repo.
- Criterios del repo seleccionado ejecutan en cwd relativo validado. Criterios de
  repos configurados pero no seleccionados se reportan como failed y bloquean verify;
  preparar worktrees/contexto para varios repos queda explicitamente en 012.
- Decision #47 fija esta frontera.

## Verificacion

```sh
npx tsc -p tsconfig.json --noEmit
npx vitest run packages/core/src/acceptance.test.ts packages/runner/src/verify.test.ts packages/runner/src/run.test.ts packages/cli/src/commands/verify.test.ts packages/api-client/src/client.test.ts packages/core/src/application/workflowActionEngine.test.ts packages/core/src/agentProfiles.test.ts
pnpm build
pnpm test:unit
npx vitest run packages/core/src/core.integration.test.ts packages/server/src/server.integration.test.ts
```

La comprobacion de integracion queda skippeada sin `DATABASE_URL`.
