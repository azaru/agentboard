# 002 - Clarify read-only y artifact-only  [P0 - riesgo presente]

Estado: resuelta.

Evidencia:
- `WorkflowConfig.mutationPolicy` acepta `code`, `artifacts_only` y `readonly`.
- `clarify` cae por defecto en `artifacts_only`, tanto al validar config como en
  runtime si la config se construye en memoria.
- El runner valida `git status --porcelain --untracked-files=all`; en
  `artifacts_only` solo permite `.agentboard/artifacts/`, `.agentboard/usage.json`,
  `.agentboard/waiting-on-human` y contexto gestionado por el runner.
- En policies no-code el runner no llama `commitAndPushBranch`, no pushea y no
  reporta `head`, por lo que no se encola `pr_open_job`.
- Tests ejecutados: `npx tsc -p tsconfig.json --noEmit`,
  `npx vitest run packages/runner/src/config.test.ts packages/runner/src/run.test.ts`.

## Problema

Los perfiles `business-clarifier` y `technical-clarifier` declaran por prompt que
deben preguntar o producir artifacts, pero el runner les da una worktree mutable y
**commitea+pushea para cualquier workflow con `exitCode===0` y verify verde**
(`run.ts:339-453`), reportando `head` -> esto encola un `pr_open_job` (#28).

No es deuda futura: un `clarify` que toque codigo abre un PR HOY. Es el bug mas
barato de arreglar y casi standalone.

## Objetivo

Que los workflows de clarificacion NO puedan producir cambios de codigo ni PRs.
Su output permitido son comments, artifacts de contexto y usage.

## Arquitectura propuesta

1. Extender runner workflow config con `mutationPolicy`:
   - `code`: comportamiento actual.
   - `artifacts_only`: puede escribir `.agentboard/artifacts` y `.agentboard/usage.json`.
   - `readonly`: no puede escribir nada salvo `.agentboard/waiting-on-human`.
2. `clarify` usa `artifacts_only` por defecto en template/perfiles.
3. El runner valida el diff del worktree antes de finish:
   - Si hay cambios fuera del allowlist de la policy, falla el run con error claro.
   - En `artifacts_only`/`readonly`, NO llama `commitAndPushBranch` y NO reporta `head`.
4. Como el runner no reporta `head`, el `pr_open_job` no se encola por construccion
   (#28). NO hace falta cambio adicional en el server.

## Cambios de codigo

- `packages/runner/src/config.ts`: schema de `mutationPolicy`.
- `packages/runner/src/run.ts`: diff allowlist + skip commit/push/head segun policy.
- `packages/core/src/projects.ts` / template `software-team.yaml`: `clarify` con policy.
- Tests de runner para allowlist y rechazo de cambios de codigo.

## Limite conocido (camino atendido)

Esta defensa vive en el runner headless. El camino atendido (CLI) no pasa por
`mutationPolicy`: un humano/agente en un estado clarify podria hacer su git normal.
Hoy el riesgo es bajo porque en el template los estados clarify son `run_workflow`
(trigger), no `queue` claimables. Si en el futuro clarify se vuelve claimable,
reforzar tambien con la mutation policy del estado a nivel dominio (no solo runner).

## Invariantes

- Implementadores (`implement`, `bugfix`, `feature`) conservan modo `code`.
- El agente nunca commitea; si hay commit, lo hace el runner solo en modo `code`.
- Garantia pre-finish y fail-fast; sin locks de filesystem fragiles.

## Tests esperados

- Clarify con solo `refined-spec.md` -> succeeded sin commit/push ni `head`.
- Clarify que modifica `src/app.ts` -> failed con error de allowlist.
- Implement workflow conserva commit/push.
- Waiting-on-human funciona en `artifacts_only`.

## Definicion de hecho

- Un clarifier no puede abrir PR ni reportar `head`.
- La salida de clarify queda limitada por contrato tecnico, no por prompt.
