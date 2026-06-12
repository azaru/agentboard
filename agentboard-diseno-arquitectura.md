# AgentBoard — Diseño de arquitectura

> **Frase de diseño:** Un sistema operativo de tareas donde Trello/Jira son solo frontends, y agentes/humanos son workers intercambiables.

-----

## 1. Concepto y posicionamiento

Sistema tipo Kanban, **UX-agnóstico**: el core es un orquestador de trabajo agéntico headless; Trello, Jira, GitHub Projects o una UI propia son solo vistas/conectores. Cada columna puede disparar un agente/workflow o actuar como cola de trabajo para humanos y agentes indistintamente (vía CLI).

### Estado del mercado

El espacio “kanban para orquestar coding agents” ya está poblado (Kangentic, Vibe Kanban, ai-agent-board, Operator, Cline Kanban, Agent Kanban…), pero **todos son dev-only y la mayoría son apps locales/Electron para un solo dev**.

### Diferenciales

1. **Headless core con UI agnóstica** — el board es un conector; Jira/Trello/Linear como frontends intercambiables. El valor está en el motor de estados + event bus, no en el UI.
1. **Target: equipos completos, no solo devs.** Columnas donde un agente lee lo que pide negocio y hace las preguntas necesarias para clarificar ambigüedades (primero negocio, luego técnica). Ataca el cuello de botella real: tickets mal especificados, no velocidad de implementación. Nadie lo tiene bien resuelto.
1. **Columna como cola unificada** — semántica pull (dev: `agentboard claim`) y push (dispara agente) en la misma abstracción.
1. **CLI con salida estructurada como contrato principal** (no MCP).

### Riesgo principal

Acabar siendo “otro gestor de tareas”. Mitigación: no construir UI de gestión de tareas (ver §8).

-----

## 2. Arquitectura general

```
┌─────────────────────────────────────────────┐
│  Adapters (entrada/salida)                  │
│  Jira │ Trello │ GitHub │ Linear │ UI propia│
└──────────────┬──────────────────────────────┘
               │ sync engine
┌──────────────▼──────────────────────────────┐
│  CORE (headless)                            │
│  - Canonical Task Model (Postgres)          │
│  - State machine (configurable, declarativa)│
│  - Event log (append-only)                  │
│  - Trigger/Policy engine                    │
│  - Queue manager (claim / lease / release)  │
└──────┬───────────────┬──────────────────────┘
       │ API REST+SSE  │ events
┌──────▼──────┐  ┌─────▼────────────────────┐
│  CLI        │  │  Runners (externos)      │
│ (dev local) │  │  cliente / gestionados   │
└─────────────┘  └──────────────────────────┘
```

**Patrón clave:** `external_event → normalize → core_event → policy → action`

Ejemplo: card movida a “Ready to Develop” → `TaskStateChanged(READY_TO_DEVELOP)` → policy checks → enqueue → agente/humano puede hacer claim.

-----

## 3. Core

### Modelo de datos

- `Board → Column → Task`, pero **la columna es solo una etiqueta sobre un estado lógico**.
- **Estado lógico ≠ columna física.** El core solo conoce `READY_TO_DEVELOP`; cada adapter declara su mapping (Trello: columna “Ready to Develop”; Jira: status “Ready for Dev”; CLI: queue `ready-to-develop`). Acoplar lógica a columnas físicas duele después — Trello, Jira, GitHub y Linear tienen modelos distintos.
- **Task vs Runs:** separar estado de ejecución. Una task en `IN_PROGRESS` puede tener N runs (Run #1: tests fallidos → Run #2: fix → Run #3: review agent). El **run** es la unidad de auditoría y coste; la **task** es la unidad de negocio.
- Campos como `Intent` y `Policy` en el modelo canónico: **no** desde el día 1 (sobre-diseño; cada campo abstracto complica todos los mappings de adapters). `Context` sí — es lo que el worker necesita para trabajar.

### Event log (append-only)

Event sourcing ligero: cada transición, claim, output de agente es un evento inmutable. Aporta auditoría, replay y reconciliación contra providers externos.

### Audit log por agente

Trazabilidad de cada run: qué leyó, qué decidió, qué comandos ejecutó, qué ficheros tocó, qué PR creó, por qué falló. Más importante que la UI.

-----

## 4. Queue manager (pieza diferencial)

- Cada columna puede ser cola pull. **Lease con TTL** (p. ej. 45 min – 2 h, renovable): `claim` asigna la task con lock temporal; si el worker muere, auto-release y la task vuelve a la cola.
- Unifica humanos y agentes: ambos son workers que hacen claim. Evita que dos agentes (o agente + humano) trabajen sobre lo mismo.
- **Concurrencia:** `SELECT ... FOR UPDATE SKIP LOCKED` en Postgres. Sin Redis ni colas externas hasta escala muy grande.

### Idempotencia (imprescindible desde el día 1)

Mover una card dos veces, reintentar un webhook o refrescar Jira no puede lanzar agentes duplicados. Clave de deduplicación de runs: `task_id + transition_id + workflow_id`, materializada como **constraint único en Postgres**.

-----

## 5. CLI (contrato principal)

- Salida estructurada: `--json` en todo, exit codes semánticos, **NDJSON para streaming** (`agentboard watch ready --json`).
- Un agente con acceso a shell (Codex, Claude Code) lo usa sin nada especial. `agentboard init` genera un `AGENTS.md`/`CLAUDE.md` documentando el contrato.

Comandos núcleo:

```
agentboard list
agentboard next --claim [--column ready-to-develop]
agentboard show / context TASK-123
agentboard move TASK-123 <state>
agentboard run TASK-123 --workflow implement-ticket
agentboard comment TASK-123 "..."
agentboard attach TASK-123 ./summary.md
agentboard release TASK-123
agentboard done TASK-123
agentboard watch <queue> --json
```

**Invariante:** el protocolo no se toca. Claim/lease, idempotencia, event log y formato de salida CLI son fijos. Configurable es el grafo de estados y los workflows. Esto mantiene a los workers intercambiables entre boards con configs distintas.

-----

## 6. Runners (ejecución de agentes)

- **El core no ejecuta agentes.** Solo emite “esta task necesita un worker de tipo X”.
- Runner = daemon que escucha vía SSE/polling, hace claim, lanza el agente (Claude Code, Codex CLI, workflow custom) en un **git worktree aislado**, y reporta vía CLI.
- Modelo GitHub Actions self-hosted runners: el código y los secrets del cliente nunca tocan tu infraestructura.
- **Dos versiones por config, misma interfaz:**
  - Runners del cliente (self-hosted, sus agentes/workflows).
  - Runners gestionados (vuestros agentes “vendidos”), que se registran contra el core con su token como si fueran externos.
- Modelo de negocio natural: core + CLI open source; workflows/runners gestionados de pago.

-----

## 7. Configuración: DSL declarativo + templates

### Principios

- Todo configurable dentro de lo posible, con **defaults seleccionables** (templates con opinión: “Software team”, “Agencia”, “Solo dev + agentes”). La mayoría de equipos nunca saldrá del template → su calidad es producto.
- **Template = artefacto versionado e instalable.** `agentboard init --template software-team` genera el YAML en el repo del cliente; lo editan, versionan en git y despliegan con `agentboard apply`. Modelo Terraform: templates oficiales mantenidos + comunidad puede publicar los suyos.
- **Config del board como código**: columnas, transiciones permitidas, triggers — versionable.

### Primitivas del DSL (~6, deben componer bien)

```yaml
states:
  clarify-business:
    on_enter:
      run_workflow: clarify
      workflow_config:
        audience: business
        context_sources: [task.description, board.docs, similar_tasks]
        output_artifact: refined-spec.md
    exit:
      requires: human_approve   # o checklist: [acceptance_criteria, edge_cases]
      to: clarify-technical

  auto-implement:
    on_enter:
      run_workflow: implement-ticket

  ready-to-develop:
    on_enter:
      mode: queue
      workers: [human, agent]
```

**Test de diseño del DSL:** si el pipeline de clarificación cabe en `run_workflow`, `exit.requires`, `output_artifact`, `mode: queue`… está bien diseñado. Si necesita un campo especial, está mal.

### Validación y migración (día 1)

- `agentboard validate`: schema + coherencia de la state machine (estados inalcanzables, transiciones huérfanas).
- Estrategia para tasks en vuelo cuando cambia el pipeline (”¿qué pasa con las 12 tasks en `clarify-business` si borro esa columna?”) definida antes del primer cliente.

-----

## 8. Workflow de clarificación (diferencial de producto)

Pipeline: `intake → clarify-business → clarify-technical → ready-to-develop → ...`
Cada columna enriquece un **documento de contexto versionado** adjunto a la task. Al hacer `claim`, el dev/agente recibe el contexto destilado, no el ticket original.

Requisitos que introduce en el core:

1. **Estado bloqueante `WAITING_ON_HUMAN`.** El agente genera preguntas y la task queda en pausa sin consumir lease. El run termina; la respuesta humana dispara un run nuevo con el contexto acumulado. La conversación de clarificación = N runs cortos.
1. **El canal de preguntas vive en el adapter, no en tu UI.** Preguntas del agente → comentarios en la card de Jira/Trello; respuestas vuelven por webhook. Si negocio tiene que entrar a tu herramienta, no responderá. → El adapter de comentarios bidireccional es parte del MVP.
1. **Criterio de salida explícito y configurable por columna.** Artefacto estructurado (user story refinada + criterios de aceptación + edge cases) + auto-avance por checklist o `human_approve`. Sin criterio de salida, el agente pregunta de más (fatiga) o de menos (no aporta).
1. **El artefacto de clarificación es el `Context` del siguiente eslabón** (negocio → técnico → implementación).

**Riesgo crítico:** la calidad de las preguntas es el producto entero en esa columna. Un agente que pregunta obviedades quema la confianza de negocio en una semana. → El agente debe leer primero el contexto disponible (docs del repo/dominio, tasks similares del event log) y preguntar solo lo que genuinamente no puede inferir.

-----

## 9. Adapters: estrategia

- **Jira Cloud primero** (con el target de equipos completos):
  - El diferencial (clarificación negocio↔dev) exige llegar donde está negocio. Negocio no entra en GitHub.
  - GitHub-first etiqueta el producto como “otra dev tool” — el primer adapter define la percepción del mercado.
  - Mitigación del dolor de Jira: **solo Jira Cloud** (no Data Center), y mapeo explícito estado-lógico ↔ status-Jira exigido en onboarding (no inferir workflows arbitrarios).
- **GitHub adapter segundo** — los devs lo pedirán, es fácil, y da el grafo natural task→branch→PR.
- **Empezar unidireccional o casi**: provider → core como entrada; core escribe comentarios/labels de vuelta pero no mueve cards. El sync bidireccional completo es el 80% del dolor; esperar a tracción.
- Event log como fuente de verdad para reconciliación.

-----

## 10. UI propia

**Sí desde el principio, pero como control plane, no como task manager.**

|Sí (admin/operador)                                                                                 |No (gestión de trabajo)                   |
|----------------------------------------------------------------------------------------------------|------------------------------------------|
|Observabilidad: runs, logs, colas, qué agente tiene qué task, costes por run/workflow               |Crear/editar/mover/asignar tareas         |
|Configuración: editor/visualizador de state machine, templates, mapeos de adapters, runners y tokens|Drag-and-drop                             |
|Vista board de **solo lectura** (demos, admin)                                                      |Cualquier cosa que compita con Jira/Linear|

**Prueba de fuego por feature:** *”¿esto lo usa el admin/operador del sistema, o alguien gestionando trabajo?”* Lo primero entra, lo segundo no. Si negocio puede trabajar en tu UI, Jira se desincroniza como fuente de verdad.

### Personas

- **Negocio** → vive en Jira (preguntas del agente como comentarios).
- **Devs** → CLI + su editor.
- **Champion que compra (lead/EM/ops)** → tu UI: ve que todo funciona y cuánto cuesta. **Su UI es la que vende.**

-----

## 11. Decisiones técnicas

1. **Postgres para todo al inicio** (tasks, eventos, colas, dedup). Sin Kafka, sin Redis. Boring tech.
1. **SSE en vez de WebSockets** para watch/streaming.
1. **Auth:** API keys por workspace + tokens scoped por runner. Sin OAuth propio al principio.
1. **No MCP**: CLI con salida estructurada como interfaz para agentes.

-----

## 12. MVP

1. Core (task model + state machine + event log + queue/lease + idempotencia)
1. DSL con las ~6 primitivas + `validate`
1. CLI completa
1. Runner local compatible con Codex/Claude Code (worktrees aislados)
1. **Un template default muy pulido** (incluye pipeline de clarificación — ahí se demuestra el diferencial sin hardcodearlo)
1. Adapter Jira Cloud (entrada + comentarios bidireccionales)
1. UI mínima: observabilidad + config (solo lectura del board)

Con esto se cubre end-to-end: “columna ready dispara agente o sirve de cola para el dev” + clarificación negocio→técnico.

-----

## 13. Riesgos resumidos

|Riesgo                                                    |Mitigación                                                                                             |
|----------------------------------------------------------|-------------------------------------------------------------------------------------------------------|
|Acabar siendo “otro task manager”                         |Cero UI de gestión; foco en columnas-trigger + colas + workers + CLI                                   |
|Sync bidireccional con Jira (donde mueren estos proyectos)|Solo Jira Cloud, mapeo explícito, empezar casi-unidireccional                                          |
|Agentes duplicados por webhooks reentregados              |Idempotencia por `task_id + transition_id + workflow_id` (constraint único)                            |
|Preguntas de clarificación de baja calidad                |Agente lee contexto (docs, event log, tasks similares) antes de preguntar; criterio de salida explícito|
|Config rota / pipeline cambiado con tasks en vuelo        |`validate` + estrategia de migración día 1                                                             |
|Ejecutar código de clientes en tu infra                   |Runners externos por defecto; los gestionados, opt-in con misma interfaz                               |