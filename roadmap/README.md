# Roadmap — Backlog ejecutable

Fecha: 2026-06-25

Este directorio baja `../roadmap.md` a tareas ejecutables. La estrategia vive en
`roadmap.md`; aqui vive el plan de implementacion. Cada tarea esta en
`roadmap/XX/YY.md`, donde `XX` es la fase y `YY` el orden dentro de la fase.

La regla de oro no cambia:

> AgentBoard gana si es el plano de control de un SDLC con estado, verificable y
> anclado en memoria, sobre tu propio stack y tus propios agentes.

Todo lo que no sirve a esa frase se congela, se elimina o se deja fuera.

## Contrato de cada tarea

Cada archivo debe ser suficientemente concreto para que un senior pueda tomarlo y
ejecutarlo sin volver a reinterpretar la estrategia. Por eso cada tarea incluye:

- `Objetivo`: resultado observable, no actividad.
- `Arquitectura`: donde vive la logica y que decisiones protege.
- `Baby steps`: pasos pequenos, ordenados y commiteables.
- `Verify`: pruebas, comandos y evidencia exigida para cerrar.
- `No hacer`: limites explicitos para evitar scope creep.
- `Decision log`: cambios esperados en `.agents/decisions.md`.

No se acepta una tarea cerrada si solo "parece" funcionar. Tiene que dejar
evidencia: tests, migracion aplicada, endpoint probado, evento emitido, cuerpo de
PR generado, o captura de UI cuando aplique.

## Orden ejecutivo

| Fase | Archivo | Tarea | Prioridad | Depende de |
|---|---|---|---|---|
| 00 | [00/00.md](./00/00.md) | Congelar plumbing y limpiar capacidades falsas | P0 | - |
| 00 | [00/01.md](./00/01.md) | Metricas de calidad de producto | P0 | - |
| 00 | [00/02.md](./00/02.md) | Endurecer runner: timeout, cancelacion, salida acotada | P0 | - |
| 01 | [01/00.md](./01/00.md) | Contrato de verificacion en el runner | P1 | 00/02 |
| 01 | [01/01.md](./01/01.md) | Criterios de aceptacion estructurados | P1 | 01/00 |
| 01 | [01/02.md](./01/02.md) | `artifact.verify` como gate transaccional | P1 | 01/00, 01/01 |
| 01 | [01/03.md](./01/03.md) | Bucle automatico de reparacion | P1 | 01/02 |
| 01 | [01/04.md](./01/04.md) | `decision.check` bloqueante | P2 | - |
| 02 | [02/00.md](./02/00.md) | Memoria semantica con pgvector y embeddings BYO | P2 | 00/01 |
| 02 | [02/01.md](./02/01.md) | Trazabilidad del porque en el PR | P2 | - |
| 02 | [02/02.md](./02/02.md) | Scoring, dedup y presupuesto de contexto | P3 | 02/00 |
| 03 | [03/00.md](./03/00.md) | Perfiles BYO-agent de referencia | P3 | 01/00, 01/01 |
| 03 | [03/01.md](./03/01.md) | Routing declarativo por capacidad | P3 | 03/00 |
| 03 | [03/02.md](./03/02.md) | Observabilidad de coste, tokens y latencia por run | P3 | 00/01 |
| 04 | [04/00.md](./04/00.md) | Dashboards del control plane | P4 | 00/01, 03/02 |
| 04 | [04/01.md](./04/01.md) | Policy gates enterprise | P4 | 01/02, 01/04 |
| 04 | [04/02.md](./04/02.md) | Multi-repo en el runner | P4 | 00/02 |
| 04 | [04/03.md](./04/03.md) | RBAC fino y audit exportable | P4 | 04/00, 04/01 |

## Ruta critica

```text
00/02 -> 01/00 -> 01/01 -> 01/02 -> 01/03
                      |
                      v
                    04/01

00/01 -> 02/00 -> 02/02
00/01 -> 03/02 -> 04/00
03/00 -> 03/01
```

La ruta critica del producto es Fase 1: runner verifica, la spec tiene criterios
estructurados, el servidor gatea el avance y el fallo abre un run de reparacion.
Sin eso AgentBoard sigue siendo otro ticket-to-PR. Fase 2 aumenta el moat por
memoria; Fase 3 baja friccion BYO-agent; Fase 4 vende governance enterprise.

## Reglas de arquitectura

- `Project` sigue siendo el limite canonico. Nada nuevo reintroduce `board`.
- El server HTTP no contiene producto: handlers parsean y delegan.
- Los adapters siguen DB-free: reciben datos preparados por core/application.
- El runner es el unico que ejecuta comandos de repo y toca git auth.
- Postgres sigue siendo fuente de verdad; pgvector es valido porque vive en Postgres.
- No se anade plumbing commodity salvo decision explicita en `.agents/decisions.md`.
- No se construye un agente de codegen propio. AgentBoard define contrato, memoria,
  gates y trazabilidad; el agente es BYO.

## Como cerrar una tarea

1. Implementar los baby steps en orden.
2. Actualizar `.agents/decisions.md` si la tarea lo exige.
3. Ejecutar los gates indicados por la tarea.
4. Revisar que no se amplio el alcance hacia el anti-roadmap.
5. Commit con mensaje rico: problema, arquitectura elegida, pruebas y riesgos.
