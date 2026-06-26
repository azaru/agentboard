# 004 - Clarify read-only y artifact-only

## Problema

Los perfiles `business-clarifier` y `technical-clarifier` declaran por prompt que
deben preguntar o producir artifacts, pero el runner les da una worktree mutable
y puede commitear cambios si el agente toca codigo.

## Objetivo

Hacer que los workflows de clarificacion no puedan producir cambios de codigo ni
PRs. Su output permitido son comments, artifacts de contexto y usage.

## Arquitectura propuesta

1. Extender runner workflow config con `mutationPolicy`.
   - `code`: comportamiento actual.
   - `artifacts_only`: puede escribir `.agentboard/artifacts` y `.agentboard/usage.json`.
   - `readonly`: no puede escribir nada salvo `waiting-on-human`.
2. `clarify` usa `artifacts_only` por defecto en template/perfiles.
3. El runner valida el diff antes de finish:
   - Si hay cambios fuera de `.agentboard/artifacts`, `.agentboard/usage.json` o
     `.agentboard/waiting-on-human`, falla el run con error claro.
   - En `artifacts_only`, no llama `commitAndPushBranch`.
4. El server no encola `pr_open_job` si el workflow/run declara policy no-code.

## Cambios de codigo

- `packages/runner/src/config.ts`: schema de `mutationPolicy`.
- `packages/runner/src/run.ts`: diff allowlist y skip commit/push.
- `packages/core/src/projects.ts`: `clarify` workflowConfig incluye policy.
- Tests de runner para allowlist y rechazo de cambios de codigo.

## Invariantes

- Implementadores (`implement`, `bugfix`, `feature`) conservan modo `code`.
- El agente nunca commitea; si hay commit, lo hace runner solo en modo `code`.
- No se meten locks de filesystem fragiles; la garantia es pre-finish y fail-fast.

## Tests esperados

- Clarify con solo `refined-spec.md` succeeded sin commit/push.
- Clarify que modifica `src/app.ts` failed.
- Implement workflow conserva commit/push.
- Waiting-on-human funciona en `artifacts_only`.

## Definicion de hecho

- Un clarifier no puede abrir PR ni reportar `head`.
- La salida de clarify queda limitada por contrato tecnico, no por prompt.
