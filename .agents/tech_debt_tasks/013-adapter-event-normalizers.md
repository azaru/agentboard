# 013 - Normalizers puros por evento en Jira/GitHub

Estado: resuelto el 2026-06-29.

## Problema

`.agents/decisions.md` mantenia una deuda activa: extraer normalizers puros por
evento si Jira/GitHub crecian mas. Los clientes HTTP provider ya estaban
separados, pero la interpretacion de payloads seguia mezclada con auth, dedupe de
deliveries, transacciones y llamadas a runtimes.

## Objetivo

Separar normalizacion pura de payloads de la orquestacion con side effects, sin
introducir runtimes nuevos ni mover DB/HTTP plumbing.

## Resolucion

- Jira extrae `packages/adapter-jira/src/normalizers.ts` para ADF/texto,
  delivery id, issue snapshots de webhook/sync, status changes y comments.
- GitHub PRs extrae `packages/adapter-github-prs/src/normalizers.ts` para estados
  de PR, external ids, agent branches y comments.
- Los handlers siguen siendo shells de orquestacion: validan auth/signature,
  deduplican deliveries, abren transacciones y ejecutan `workItems`/`comments`.
- Los exports publicos existentes se mantienen via `index.ts`.

## Verificacion

```sh
npx tsc -p packages/adapter-jira/tsconfig.json --noEmit
npx tsc -p packages/adapter-github-prs/tsconfig.json --noEmit
npx vitest run packages/adapter-jira/src/jira.test.ts packages/adapter-github-prs/src/github-prs.test.ts
```
