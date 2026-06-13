# AgentBoard — Architecture design

> **Design phrase:** A task operating system where Trello/Jira are just frontends, and agents/humans are interchangeable workers.

-----

## 1. Concept and positioning

A Kanban-style system, **UX-agnostic**: the core is a headless agentic work orchestrator; Trello, Jira, GitHub Projects or a custom UI are just views/connectors. Each column can trigger an agent/workflow or act as a work queue for humans and agents interchangeably (via CLI).

### Market landscape

The "kanban for orchestrating coding agents" space is already crowded (Kangentic, Vibe Kanban, ai-agent-board, Operator, Cline Kanban, Agent Kanban…), but **they are all dev-only and most are local/Electron apps for a single dev**.

### Differentiators

1. **Headless core with UI-agnostic design** — the board is a connector; Jira/Trello/Linear as interchangeable frontends. The value is in the state engine + event bus, not the UI.
1. **Target: whole teams, not just devs.** Columns where an agent reads what the business asks for and asks the questions needed to clarify ambiguities (business first, then technical). It attacks the real bottleneck: poorly-specified tickets, not implementation speed. Nobody has solved this well.
1. **Column as a unified queue** — pull semantics (dev: `agentboard claim`) and push (trigger an agent) under the same abstraction.
1. **CLI with structured output as the primary contract** (not MCP).

### Main risk

Ending up as "just another task manager." Mitigation: don't build a task-management UI (see §8).

-----

## 2. Overall architecture

```
┌─────────────────────────────────────────────┐
│  Adapters (input / output)                  │
│  Jira │ Trello │ GitHub │ Linear │ own UI   │
└──────────────┬──────────────────────────────┘
               │ sync engine
┌──────────────▼──────────────────────────────┐
│  CORE (headless)                            │
│  - Canonical Task Model (Postgres)          │
│  - State machine (configurable, declarative)│
│  - Event log (append-only)                  │
│  - Trigger/Policy engine                    │
│  - Queue manager (claim / lease / release)  │
└──────┬───────────────┬──────────────────────┘
       │ REST+SSE API  │ events
┌──────▼──────┐  ┌─────▼────────────────────┐
│  CLI        │  │  Runners (external)      │
│ (dev local) │  │  self-hosted / managed   │
└─────────────┘  └──────────────────────────┘
```

**Key pattern:** `external_event → normalize → core_event → policy → action`

Example: card moved to "Ready to Develop" → `TaskStateChanged(READY_TO_DEVELOP)` → policy checks → enqueue → agent/human can claim.

-----

## 3. Core

### Data model

- `Board → Column → Task`, but **the column is just a label over a logical state**.
- **Logical state ≠ physical column.** The core only knows `READY_TO_DEVELOP`; each adapter declares its mapping (Trello: "Ready to Develop" column; Jira: "Ready for Dev" status; CLI: `ready-to-develop` queue). Coupling logic to physical columns hurts later — Trello, Jira, GitHub and Linear have different models.
- **Task vs Runs:** separate execution state. A task in `IN_PROGRESS` can have N runs (Run #1: failing tests → Run #2: fix → Run #3: review agent). The **run** is the unit of audit and cost; the **task** is the unit of business.
- Fields like `Intent` and `Policy` in the canonical model: **not** from day 1 (over-design; every abstract field complicates all adapter mappings). `Context` yes — it's what the worker needs to do the work.

### Event log (append-only)

Lightweight event sourcing: every transition, claim, and agent output is an immutable event. It provides audit, replay and reconciliation against external providers.

### Per-agent audit log

Traceability of each run: what it read, what it decided, which commands it ran, which files it touched, which PR it created, why it failed. More important than the UI.

-----

## 4. Queue manager (differentiating piece)

- Each column can be a pull queue. **Lease with TTL** (e.g. 45 min – 2 h, renewable): `claim` assigns the task with a temporary lock; if the worker dies, auto-release and the task returns to the queue.
- Unifies humans and agents: both are workers that claim. Prevents two agents (or agent + human) from working on the same thing.
- **Concurrency:** `SELECT ... FOR UPDATE SKIP LOCKED` in Postgres. No Redis or external queues until very large scale.

### Idempotency (essential from day 1)

Moving a card twice, retrying a webhook or refreshing Jira must not launch duplicate agents. Run deduplication key: `task_id + transition_id + workflow_id`, materialized as a **unique constraint in Postgres**.

-----

## 5. CLI (primary contract)

- Structured output: `--json` everywhere, semantic exit codes, **NDJSON for streaming** (`agentboard watch ready --json`).
- An agent with shell access (Codex, Claude Code) uses it without anything special. `agentboard init` generates an `AGENTS.md`/`CLAUDE.md` documenting the contract.

Core commands:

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

**Invariant:** the protocol is untouchable. Claim/lease, idempotency, event log and CLI output format are fixed. What's configurable is the state graph and the workflows. This keeps workers interchangeable across boards with different configs.

-----

## 6. Runners (agent execution)

- **The core does not execute agents.** It only emits "this task needs a worker of type X".
- Runner = daemon that listens via SSE/polling, claims, launches the agent (Claude Code, Codex CLI, custom workflow) in an **isolated git worktree**, and reports via CLI.
- GitHub Actions self-hosted runners model: the client's code and secrets never touch your infrastructure.
- **Two versions by config, same interface:**
  - Client runners (self-hosted, their agents/workflows).
  - Managed runners (your "sold" agents), which register against the core with their token as if they were external.
- Natural business model: core + CLI open source; managed workflows/runners are paid.

-----

## 7. Configuration: declarative DSL + templates

### Principles

- Everything configurable where possible, with **selectable defaults** (opinionated templates: "Software team", "Agency", "Solo dev + agents"). Most teams will never leave the template → its quality is the product.
- **Template = versioned, installable artifact.** `agentboard init --template software-team` generates the YAML in the client's repo; they edit it, version it in git and deploy with `agentboard apply`. Terraform model: maintained official templates + the community can publish their own.
- **Board config as code**: columns, allowed transitions, triggers — versionable.

### DSL primitives (~6, must compose well)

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
      requires: human_approve   # or checklist: [acceptance_criteria, edge_cases]
      to: clarify-technical

  auto-implement:
    on_enter:
      run_workflow: implement-ticket

  ready-to-develop:
    on_enter:
      mode: queue
      workers: [human, agent]
```

**DSL design test:** if the clarification pipeline fits into `run_workflow`, `exit.requires`, `output_artifact`, `mode: queue`… it's well designed. If it needs a special field, it's wrong.

### Validation and migration (day 1)

- `agentboard validate`: schema + state-machine coherence (unreachable states, orphaned transitions).
- Strategy for in-flight tasks when the pipeline changes ("what happens to the 12 tasks in `clarify-business` if I delete that column?") defined before the first client.

-----

## 8. Clarification workflow (product differentiator)

Pipeline: `intake → clarify-business → clarify-technical → ready-to-develop → ...`
Each column enriches a **versioned context document** attached to the task. On `claim`, the dev/agent receives the distilled context, not the original ticket.

Requirements it introduces in the core:

1. **Blocking state `WAITING_ON_HUMAN`.** The agent generates questions and the task is paused without consuming a lease. The run ends; the human reply triggers a new run with the accumulated context. The clarification conversation = N short runs.
1. **The question channel lives in the adapter, not in your UI.** Agent questions → comments on the Jira/Trello card; replies come back via webhook. If the business has to enter your tool, they won't reply. → The bidirectional comments adapter is part of the MVP.
1. **Explicit, per-column configurable exit criterion.** Structured artifact (refined user story + acceptance criteria + edge cases) + auto-advance by checklist or `human_approve`. Without an exit criterion, the agent asks too much (fatigue) or too little (no value).
1. **The clarification artifact is the `Context` of the next link** (business → technical → implementation).

**Critical risk:** the quality of the questions is the entire product in that column. An agent that asks obvious things burns the business's trust within a week. → The agent must first read the available context (repo/domain docs, similar tasks from the event log) and ask only what it genuinely cannot infer.

-----

## 9. Adapters: strategy

- **Jira Cloud first** (given the whole-teams target):
  - The differentiator (business↔dev clarification) requires reaching where the business is. The business doesn't go into GitHub.
  - GitHub-first brands the product as "another dev tool" — the first adapter defines market perception.
  - Mitigating Jira's pain: **Jira Cloud only** (not Data Center), and explicit logical-state ↔ Jira-status mapping required at onboarding (don't infer arbitrary workflows).
- **GitHub adapter second** — devs will ask for it, it's easy, and it gives the natural task→branch→PR graph.
- **Start unidirectional or nearly so**: provider → core as input; the core writes back comments/labels but doesn't move cards. Full bidirectional sync is 80% of the pain; wait for traction.
- Event log as the source of truth for reconciliation.

-----

## 10. Own UI

**Yes from the start, but as a control plane, not a task manager.**

|Yes (admin/operator)                                                                                |No (work management)                      |
|----------------------------------------------------------------------------------------------------|------------------------------------------|
|Observability: runs, logs, queues, which agent has which task, costs per run/workflow               |Create/edit/move/assign tasks             |
|Configuration: state-machine editor/viewer, templates, adapter mappings, runners and tokens         |Drag-and-drop                             |
|**Read-only** board view (demos, admin)                                                             |Anything that competes with Jira/Linear   |

**Litmus test per feature:** *"does the system admin/operator use this, or someone managing work?"* The former gets in, the latter doesn't. If the business can work in your UI, Jira desyncs as the source of truth.

### Personas

- **Business** → lives in Jira (agent questions as comments).
- **Devs** → CLI + their editor.
- **The champion who buys (lead/EM/ops)** → your UI: sees that everything works and how much it costs. **Their UI is the one that sells.**

-----

## 11. Technical decisions

1. **Postgres for everything at the start** (tasks, events, queues, dedup). No Kafka, no Redis. Boring tech.
1. **SSE instead of WebSockets** for watch/streaming.
1. **Auth:** API keys per workspace + tokens scoped per runner. No own OAuth at the start.
1. **No MCP**: CLI with structured output as the interface for agents.

-----

## 12. MVP

1. Core (task model + state machine + event log + queue/lease + idempotency)
1. DSL with the ~6 primitives + `validate`
1. Full CLI
1. Local runner compatible with Codex/Claude Code (isolated worktrees)
1. **One very polished default template** (includes the clarification pipeline — that's where the differentiator is demonstrated without hardcoding it)
1. Jira Cloud adapter (input + bidirectional comments)
1. Minimal UI: observability + config (read-only board view)

This covers end-to-end: "ready column triggers an agent or serves as a queue for the dev" + business→technical clarification.

-----

## 13. Risks summary

|Risk                                                      |Mitigation                                                                                             |
|----------------------------------------------------------|-------------------------------------------------------------------------------------------------------|
|Ending up as "just another task manager"                  |Zero management UI; focus on trigger-columns + queues + workers + CLI                                   |
|Bidirectional sync with Jira (where these projects die)   |Jira Cloud only, explicit mapping, start nearly-unidirectional                                         |
|Duplicate agents from re-delivered webhooks               |Idempotency by `task_id + transition_id + workflow_id` (unique constraint)                              |
|Low-quality clarification questions                       |Agent reads context (docs, event log, similar tasks) before asking; explicit exit criterion            |
|Broken config / pipeline changed with in-flight tasks     |`validate` + migration strategy on day 1                                                               |
|Running client code on your infra                         |External runners by default; managed ones opt-in with the same interface                               |
