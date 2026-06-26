# 006 - Enforcement real de `exit.requires: human_approve`

## Problema

El workflow modela `exit.requires: human_approve`, pero `moveProjectTask` no lo
enforcea directamente. La epica 14 implementa `policy_gates.require_human_approval`
para target states; eso no equivale a respetar cada `exit.requires` local.

## Objetivo

Hacer que `exit.requires` sea una regla transaccional del dominio.

## Arquitectura propuesta

1. En `moveProjectTask`, antes de mutar estado, evaluar `state.exit.requires`.
2. Para `human_approve`:
   - Actor automatizado (`system`, adapters, workers marcados como daemon) bloquea.
   - Actor humano/admin o token worker con `source=attended-cli` permite.
3. Para checklist:
   - No implementarlo como texto advisory. Crear estado de checklist por task o
     exigir que el checklist este marcado antes de salir.
4. Emitir eventos:
   - `exit.requirement_allowed`
   - `exit.requirement_blocked`
5. Mantener `policy_gates` como composicion enterprise adicional, no sustituto.

## Cambios de codigo

- Core:
  - Helper `evaluateExitRequirements`.
  - Integracion en `moveProjectTask` y `completeProjectTask`.
- Auth/context:
  - Pasar actor/source suficiente desde API/CLI/adapter para clasificar humano.
- Tests:
  - Business clarify no avanza por actor automatizado.
  - Avanza por actor humano.
  - Checklist bloquea si incompleta.

## Invariantes

- Server HTTP sigue sin reglas de producto.
- La decision vive en core/application.
- Back compatibility no importa: proyecto no esta en produccion.

## Riesgos

- Clasificacion de humano puede ser ambigua. Resolver con payload explicito
  `source=attended-cli` y rol/token; no inferir por nombre libre.

## Definicion de hecho

- `exit.requires` deja de ser decorativo.
- Los eventos de audit explican quien aprobo y por que se permitio/bloqueo.
