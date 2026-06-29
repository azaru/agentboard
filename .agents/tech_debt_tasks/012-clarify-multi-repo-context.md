# 012 - Contexto multi-repo read-only para clarify  [P4, depende de 009]

Estado: resuelto el 2026-06-29.

> Diferir hasta demanda real. Depende de 009 (technical-scope.json) para saber que
> repos inspeccionar. El indexador read-only completo es scope grande; abrirlo solo
> cuando un proyecto real necesite clarify cruzando front/back/infra.

## Problema

Roadmap 15 cerro multi-repo para ejecucion: cada run selecciona un repo. Pero una
clarificacion tecnica puede necesitar inspeccionar frontend, backend e infra en
la misma pregunta/spec.

## Objetivo

Dar a `clarify` capacidad read-only multi-repo sin mover git auth al server y sin
crear worktrees mutables de todos los repos.

## Arquitectura propuesta

1. Mantener decision #38: multi-repo vive en runner.
2. El runner produce evidencia local read-only por repos declarados:
   - `repo.index`: arbol filtrado, package manifests, root files relevantes.
   - `repo.search`: resultados de busqueda lexical por query del work item.
   - `repo.snippets`: snippets con path, repoKey, line ranges y hash.
3. Nuevo source key para workflows:
   - `repo.context` o `project.repos`.
4. El server no recibe credenciales ni paths locales permanentes.
   - El runner puede adjuntar esta evidencia al work item como artifact temporal
     o enviarla en finish/start? Mejor: endpoint runner-side no aplica; para MVP,
     el runner renderiza seccion local en `context.md` antes de invocar agente.
5. Para cache/resume, el runner calcula `repoContextHash` por repo y lo reporta
   en run output/context metadata.

## Cambios de codigo

- Runner:
  - Indexador read-only por repo configurado.
  - Limites de tamano y allowlist de archivos.
  - Render en `stable.md`.
- Workflow config:
  - `repo_context: { repos: ['api','web'], mode: 'index+search', limits: ... }`.
- Technical scope:
  - `tech-spec` debe declarar repos afectados a partir de esta evidencia.

## Invariantes

- Git auth sigue local al runner.
- El server solo ve evidencia/metadata, no secretos ni filesystem paths sensibles.
- No se clona nada desde server.

## Tests esperados

- Runner con dos repos renderiza evidencia de ambos.
- Limites impiden contextos gigantes.
- Repo no declarado no se inspecciona.
- Resume conserva `repoContextHash` si no cambian HEADs.

## Definicion de hecho

- Clarify tecnico puede citar paths de varios repos.
- El plan tecnico puede seleccionar repos afectados sin ejecutar codigo.

## Resolucion

- `repo_context` se activa desde `workflow_config` (`true` o config con `repos` y
  limites) y queda sembrado en el template `software-team`, `agentboard init` y el
  proyecto built-in.
- El runner inspecciona solo repos declarados en `runner.yaml`; si no hay lista
  explicita usa `technical-scope.json` cuando existe y, si no, todos los repos
  configurados.
- `.agentboard/context.md` incluye una seccion `## Repo context` con arbol
  filtrado y root files acotados. `.agentboard/run.json` y `runs.output` guardan
  hashes por repo y un `repoContextHash`/`repo_context_hash` combinado.
- La implementacion no mueve git auth, paths permanentes ni clones al server.
  Search/snippets e indexador profundo quedan fuera del MVP.

## Verificacion

```sh
npx tsc -p tsconfig.json --noEmit
npx vitest run packages/runner/src/repoContext.test.ts packages/runner/src/run.test.ts packages/runner/src/config.test.ts packages/core/src/config.test.ts
pnpm build
pnpm test:unit
npx vitest run packages/core/src/core.integration.test.ts packages/server/src/server.integration.test.ts
```
