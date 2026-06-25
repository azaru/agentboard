# 11 — Perfiles BYO-agent de referencia

- **Fase:** 3
- **Prioridad:** P3
- **Estado:** done
- **Baby steps:** [`11/`](./11/)

## Intencion

Demostrar agnosticismo real: el mismo workflow corre con agentes distintos
cambiando perfil/comando. Recetas para Claude Code, Codex CLI, Cursor CLI y
OpenHands.

## Arquitectura protegida

- Contrato shell + perfiles, no integraciones core por agente.
- El agente escribe artifacts y respeta verify.
- Sirve para modo atendido y daemon.

## Verify de la epica

- Dos agentes distintos ejecutan el mismo workflow.
- Recetas versionadas.
- No aparece plugin system de agentes.

## Estado

done
