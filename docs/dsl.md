# Workflow Template DSL

Declarative YAML for **internal template authoring, development fixtures, and admin import/export**.

AgentBoard is a SaaS product. Customers should create and configure projects through UI/API flows backed by Postgres. The product must not require one YAML file per customer or per project.

The DSL remains useful as:

- the source format for built-in workflow templates in `templates/`,
- a fixture format for local development and tests,
- an admin import/export/debugging format,
- a migration aid for existing project workflow configs.

Runtime customer projects store parsed workflow config in the database. YAML is not the SaaS source of truth.

## Primitives (6 — if a pipeline needs a special field, the design is wrong)

1. `states.<id>` — logical state. Kebab-case id. **Logical state ≠ physical column**; adapters map provider columns to these ids.
2. `on_enter.run_workflow` (+ `workflow_config`) — entering the state creates a pending run for that workflow. `workflow_config` is passed through verbatim to the runner; well-known keys: `audience`, `context_sources`, `output_artifact`.
3. `on_enter.mode: queue` (+ `workers: [human, agent]`) — the state is a pull queue; workers claim with lease.
4. `exit.requires` — gate before leaving: `human_approve` or `checklist: [...]`. (MVP: validated and stored; enforcement is the approving human doing the `move` — the gate is advisory metadata for workers/UI.)
5. `exit.to` — default next state (auto-advance target).
6. `transitions: [...]` — additional allowed destination states. Allowed moves = `exit.to` + `transitions`. A state with neither allows any move (open state).

Top-level: `name` (required for template/import identity), `initial_state` (required), `done_state` (required), `states` (required), `adapters` (optional for adapter-backed templates).

## Example

```yaml
name: software-team
initial_state: intake
done_state: done

states:
  intake:
    transitions: [clarify-business]

  clarify-business:
    on_enter:
      run_workflow: clarify
      workflow_config:
        audience: business
        context_sources: [task.description, board.docs, similar_tasks]
        output_artifact: refined-spec.md
    exit:
      requires: human_approve
      to: clarify-technical

  clarify-technical:
    on_enter:
      run_workflow: clarify
      workflow_config:
        audience: technical
        output_artifact: tech-spec.md
    exit:
      requires: human_approve
      to: ready-to-develop

  ready-to-develop:
    on_enter:
      mode: queue
      workers: [human, agent]
    transitions: [in-progress]

  in-progress:
    transitions: [review, ready-to-develop]

  review:
    transitions: [done, in-progress]

  done: {}

adapters:
  jira:
    project: AB
    status_map:
      "Backlog": intake
      "Clarify (Business)": clarify-business
      "Clarify (Tech)": clarify-technical
      "Ready for Dev": ready-to-develop
      "In Progress": in-progress
      "In Review": review
      "Done": done
```

## Validation (`agentboard validate`, `POST /v1/boards/validate`)

Implemented in core (`parseConfig(yaml: string)`), zod schema + graph checks. These validation rules apply to YAML import/template authoring and to project creation/update when the same structured config is submitted through UI/API. Errors (fail):
- YAML parse error / schema mismatch (unknown keys are errors — typo protection).
- `initial_state` / `done_state` / any `exit.to` / `transitions` entry / `status_map` value referencing an undeclared state.
- `mode: queue` without `workers`, or `run_workflow` together with `mode: queue` in the same `on_enter` (a state is a trigger or a queue, not both).
- Unreachable states (not reachable from `initial_state` via `exit.to`/`transitions`) — except open-transition graphs (if any state allows-any, reachability can't be proven: downgrade to warning).
- No path from `initial_state` to `done_state`.

Warnings (apply proceeds): state with no inbound and no outbound transitions; `exit.requires` on a state without `exit.to`.

## In-flight migration

When updating an existing project workflow: every state that currently holds tasks must still exist in the new config. If not, apply/update is rejected with `migration_needed` listing the orphaned tasks, unless the request includes `migrate: { "<removed-state>": "<target-state>" }` for every orphaned state. Extra migrate source states and targets outside the new config are rejected with `validation_failed`. When valid, tasks are bulk-moved (emitting `task.state_changed` per task, **without** firing on_enter triggers) and the config is applied atomically in one transaction.
