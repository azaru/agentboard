# 009 - Contrato tecnico de alcance para salida de clarify  [P3, capstone]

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
