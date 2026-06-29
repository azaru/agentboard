# 007 - Metadata persistente para routing por tarea  [P3, habilita 011/009]

## Problema

El runner prioriza `task.metadata.runnerRepo/repo/repository`, pero `tasks` no
persisten metadata. La ruta existe en codigo del runner, pero no hay contrato
operativo para alimentarla.

## Objetivo

Hacer que la tarea pueda declarar metadata de routing sin inventar workflows
artificiales ni meter conocimiento de repo en adapters.

## Arquitectura propuesta

1. Anadir `tasks.metadata jsonb not null default '{}'`.
2. Exponer metadata en DTOs project-scoped.
3. Permitir set controlado:
   - create task: `metadata`.
   - patch task metadata endpoint o operacion application layer.
   - technical clarify puede proponer metadata via `technical-scope.json` (ver 009),
     pero la aplicacion debe aprobarla/adjuntarla explicitamente.
4. Validacion:
   - keys reservadas: `runnerRepo`, `repo`, `repository`, `taskType`, `components`.
   - no secretos; limites de tamano.

## Cambios de codigo

- Migracion.
- `Task` type/row mapper/presenter/api-client.
- Create/list/get task routes.
- Runner test ya existente se vuelve realmente alcanzable con DTO.

## Invariantes

- Metadata no reemplaza workflow config; solo da senales por tarea.
- Adapters no escriben metadata arbitraria salvo config explicita.
- Project sigue siendo scope canonico.

## Tests esperados

- Crear task con metadata persiste y aparece en work item.
- Runner selecciona repo desde metadata persistida.
- Metadata demasiado grande o con tipo invalido falla.

## Definicion de hecho

- La prioridad `task_metadata` de `selectRunnerRepo` deja de ser fantasma.
- Una task puede dirigir implementacion a repo correcto sin crear workflow nuevo.
