# 011 - Acceptance y verify repo-scoped  [P4, depende de 007 y 009]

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
