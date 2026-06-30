import type { Command } from 'commander';
import { existsSync, mkdirSync, writeFileSync } from 'fs';

// Embedded template — sourced from templates/software-team.yaml at build time
const SOFTWARE_TEAM_YAML = `# AgentBoard — software-team template
#
# Admin/dev export: agentboard init --template software-team
#
# This is the flagship template. It implements the full clarification pipeline:
#   intake → clarify-business → clarify-technical → ready-to-develop → in-progress → review → done
#
# The pipeline's thesis: badly-specified tickets are the bottleneck, not dev speed.
# Business clarifies the "what", engineering clarifies the "how", then the work queue
# (pull model, humans and agents interchangeable) takes over.
#
# Product usage: customers should select this as a built-in project template and
# configure integrations/status mappings through UI/API. This YAML source is for
# template authoring, local fixtures, admin import/export, and debugging.

# ── Top-level keys ────────────────────────────────────────────────────────────

# name: project template identifier.
# New task keys are short decimal strings scoped to the project (1, 2, ...).
name: software-team

# initial_state: every new mirrored task (created via API, CLI, or integration webhook) lands here.
# The core fires the trigger policy for this state on task creation.
initial_state: intake

# done_state: terminal state. \`agentboard done <KEY>\` moves here regardless of
# the current state (still respects transition rules — done must be reachable).
done_state: done

# ── States ────────────────────────────────────────────────────────────────────
#
# Each key under \`states\` is a logical state id (kebab-case).
# Logical state ≠ physical column — Jira/Trello/Linear map their statuses to
# these ids; the core only knows these ids and never hardcodes column names.
#
# Primitives available per state:
#
#   on_enter.run_workflow   — entering this state creates a pending run for this
#                             workflow name. A runner that owns the workflow picks
#                             it up, claims the task lease, and executes.
#
#   on_enter.workflow_config — passed verbatim to the runner via the env var
#                             $AGENTBOARD_WORKFLOW_CONFIG (JSON). Well-known keys:
#                             \`audience\`, \`context_sources\`, \`output_artifact\`.
#                             You can add any keys your runner needs.
#
#   on_enter.mode: queue    — state is a pull queue instead of a trigger.
#                             Workers call \`agentboard next --claim\` to atomically
#                             pick the oldest unclaimed task (SKIP LOCKED).
#
#   on_enter.workers        — which worker types may claim from this queue.
#                             Values: human, agent. Both can coexist.
#
#   on_enter.claim_to       — optional state transition applied atomically when
#                             a worker claims an item from the queue.
#
#   exit.requires           — gate before a task may leave this state.
#                             human_approve: a human explicitly calls \`agentboard move\`.
#                             checklist: [item, …]: named checklist items must be
#                             checked off before the task may leave the state.
#
#   on_enter.actions        — domain actions evaluated by core. \`decision.check\`
#                             defaults to \`mode: warn\`; set \`mode: block\` with
#                             required \`areas\` to prevent leaving the state until
#                             accepted ADRs cover those areas.
#
#   exit.to                 — default next state (auto-advance target for agents
#                             and the target shown to UI when one move makes sense).
#
#   transitions: [s, …]    — additional allowed destination states.
#                             Allowed moves = exit.to + transitions.
#                             A state with neither allows any move (open state).
#
# Validation rules enforced by \`agentboard validate\` / the admin import validator:
#   - run_workflow and mode: queue cannot coexist in the same on_enter block.
#   - mode: queue requires workers to be set.
#   - All states referenced in exit.to, transitions, and status_map must be declared.
#   - Every state must be reachable from initial_state.
#   - There must be a path from initial_state to done_state.

states:

  # ── 1. Intake ──────────────────────────────────────────────────────────────
  # Landing zone for new mirrored tickets. Tasks arrive here via Jira/GitHub/etc.
  # integration webhooks, REST API, or CLI. No automated trigger — a human decides when
  # the ticket is ready to be refined and moves it to clarify-business.
  #
  # Keeping intake separate from clarify-business avoids spamming the
  # clarification agent with tickets that haven't been triaged yet.
  intake:
    # Only one allowed move: push to business clarification.
    # This constraint prevents skipping clarification by accident.
    transitions: [clarify-business]

  # ── 2. Clarify — Business ──────────────────────────────────────────────────
  # The agent reads the raw external ticket, project docs, similar historical tasks,
  # and relevant code/repo evidence, then surfaces only the questions that genuinely
  # cannot be inferred.
  # Questions are posted as Jira comments (business never needs to open AgentBoard).
  # Human answers trigger a fresh run via the comment → waiting_on_human policy.
  # The output artifact (refined-spec.md) becomes context for the next stage.
  #
  # Clarification is N short runs, not one long one: the agent reads first,
  # infers what it can, asks exactly one blocking question at a time with a
  # recommended answer, parks with status waiting_on_human (lease released),
  # and resumes when the human replies. Each reply → new run with all accumulated context.
  clarify-business:
    on_enter:
      actions:
        - type: context.prepare
          sources: [task.description, project.docs, similar_tasks, project.decisions]
        - type: decision.check
          # Default mode is warn. Use \`mode: block\` only when accepted ADR
          # coverage is mandatory before this state may transition.
          areas: [context, workflow-actions, adapters]
      # run_workflow: the workflow name the runner must define in runner.yaml.
      # "clarify" is the built-in template workflow that reads context, challenges
      # ambiguous wording, asks the minimum necessary blocking question, and writes
      # the output_artifact when done.
      run_workflow: clarify
      workflow_config:
        # audience: drives the agent prompt — business vs technical framing.
        # "business" instructs the agent to avoid implementation detail and focus
        # on goals, user stories, expected behavior, acceptance criteria,
        # and user-facing behaviour.
        audience: business
        required_role: product
        # context_sources: what the agent MUST read before asking anything.
        # Reading context first prevents asking questions already answered in docs or decisions.
        #   task.description  — the raw ticket text as submitted
        #   project.docs      — the project's documentation corpus
        #   similar_tasks     — last 5 done tasks with their context docs (from the event log)
        context_sources: [task.description, project.docs, similar_tasks, project.decisions]
        decision_areas: [context, workflow-actions, adapters]
        question_audit_artifact: clarification-question-analysis.md
        # question_contract: explain why a question is allowed at all.
        # The agent must read docs/code first, infer what it can, ask exactly one
        # blocking question, include a recommended answer, and document why it
        # was not inferable and why it blocks progress.
        question_contract:
          - Review docs, prior conversation, previous runs, and relevant code before asking.
          - Infer what can be inferred and challenge ambiguous terms.
          - Ask exactly one blocking question at a time.
          - Include a recommended answer in the question comment.
          - Explain in the audit artifact why the answer was not inferable and why it blocks progress.
        # output_artifact: filename the agent writes in the worktree under
        # .agentboard/context/. The runner attaches it as a versioned ContextDoc
        # on the task (POST /v1/projects/:id/tasks/:key/context). Later stages read it on claim.
        output_artifact: refined-spec.md
        # output_contract: refined-spec.md must stay useful and deterministic.
        output_contract:
          - business objective
          - users/stakeholders
          - user stories
          - in scope
          - expected behavior
          - non-goals
          - acceptance criteria
          - business plan
          - inferred answers/evidence
          - assumptions
          - rejected interpretations
          - residual risks/questions
    on_run_finished:
      actions:
        - type: artifact.validate
          required: [refined-spec.md]
    exit:
      # Business clarify is complete when refined-spec.md validates. A successful
      # run auto-advances to technical clarify; blocking questions use
      # waiting_on_human instead of parking the state for manual approval.
      to: clarify-technical
    clarify_sla:
      warn_after: 2d
      escalate_after: 5d
      notify:
        comment: true

  # ── 3. Clarify — Technical ─────────────────────────────────────────────────
  # Engineering reads refined-spec.md and produces a technical breakdown:
  # implementation plan, affected components/paths, data/API/workflow changes,
  # edge cases, risks, and verification.
  # If no blocking technical question remains, the item auto-advances to the
  # development queue. The output (tech-spec.md) is what the implementing agent
  # receives on claim.
  clarify-technical:
    on_enter:
      actions:
        - type: context.prepare
          sources: [task.description, context.refined-spec, project.docs, similar_tasks, project.decisions]
        - type: decision.check
          areas: [context, workflow-actions, adapters]
      run_workflow: clarify
      workflow_config:
        audience: technical
        required_role: engineering
        # At this stage the agent also has refined-spec.md from the previous step.
        # The agent must still inspect existing code before asking anything.
        context_sources: [task.description, context.refined-spec, project.docs, similar_tasks, project.decisions]
        decision_areas: [context, workflow-actions, adapters]
        # repo_context: runner-local read-only repo index rendered into context.md.
        repo_context: true
        question_audit_artifact: clarification-question-analysis.md
        question_contract:
          - Inspect the relevant code and docs before asking.
          - Infer what can be inferred from the existing system.
          - Ask exactly one blocking question at a time.
          - Include a recommended answer in the question comment.
          - Explain in the audit artifact why the answer was not inferable and why it blocks progress.
        # tech-spec.md: implementation plan, component list, edge cases, acceptance criteria.
        # technical-scope.json: machine contract for affected repos, paths, owners, risks and verification plan.
        # output_artifacts: files the agent must attach before this state can close.
        output_artifacts: [tech-spec.md, acceptance.json, technical-scope.json]
        technical_scope_artifact: technical-scope.json
        output_artifact: tech-spec.md
        output_contract:
          - implementation plan
          - components/paths
          - data/API/workflow changes
          - edge cases
          - verification plan
          - risks
          - inferred answers/evidence
          - assumptions
          - rejected interpretations
    # Example acceptance.json:
    # {
    #   "schemaVersion": 2,
    #   "criteria": [
    #     { "id": "tests-pass", "description": "Unit tests pass.", "repo": "api", "cwd": ".", "scope": "service", "check": { "type": "command", "command": "pnpm install --frozen-lockfile --offline && pnpm test" } }
    #   ]
    # }
    # Example technical-scope.json:
    # {
    #   "schemaVersion": 1,
    #   "affectedRepos": [{ "repo": "api", "reason": "API endpoint changes", "confidence": "high" }],
    #   "components": [{ "repo": "api", "pathGlob": "packages/api/**", "type": "backend" }],
    #   "owners": ["platform"],
    #   "reviewers": ["tech-lead"],
    #   "risks": ["migration risk"],
    #   "noGoZones": ["packages/billing/legacy/**"],
    #   "verificationPlan": [{ "acceptanceId": "tests-pass", "repo": "api", "command": "pnpm install --frozen-lockfile --offline && pnpm test" }],
    #   "implementationNotes": "Keep changes inside packages/api."
    # }
    on_run_finished:
      actions:
        - type: artifact.validate
          required: [tech-spec.md, acceptance.json, technical-scope.json]
          acceptance: [acceptance.json]
    exit:
      to: ready-to-develop
    clarify_sla:
      warn_after: 2d
      escalate_after: 5d
      notify:
        comment: true

  # ── 4. Ready to Develop ────────────────────────────────────────────────────
  # Pull queue — both humans and agents claim work from here.
  # Claim semantics: \`agentboard next --claim\` is atomic (SELECT … FOR UPDATE SKIP LOCKED).
  # Two workers can never claim the same task.
  #
  # On claim, the worker receives the distilled context: refined-spec.md + tech-spec.md + acceptance.json + technical-scope.json,
  # not the original raw ticket. This is the core value of the clarification pipeline.
  #
  # Lease default: 60 min, renewable by re-claiming with the same worker name.
  # If a worker (human or agent) goes silent, the lease expires and the task
  # returns to the queue automatically — no manual cleanup needed.
  ready-to-develop:
    on_enter:
      # mode: queue turns this state into a claimable pool. No auto-trigger.
      # Do NOT combine mode: queue with run_workflow in the same on_enter block.
      mode: queue
      # workers: human and agent are both valid claimants; the protocol is identical.
      # An agent runner uses \`agentboard next --claim\`; a developer does the same.
      workers: [human, agent]
      # Claiming work starts implementation and mirrors the transition externally.
      claim_to: in-progress
    # in-progress is the only valid next step — skip straight to review is not allowed.
    transitions: [in-progress]

  # ── 5. In Progress ─────────────────────────────────────────────────────────
  # Active implementation. The claiming worker (human or agent) holds the lease.
  # Worker calls \`agentboard done <KEY>\` to move to done_state, or
  # \`agentboard move <KEY> review\` to request a review.
  # Moving back to ready-to-develop releases the lease and re-queues the task
  # (e.g. blocked, needs help, or the dev wants a different agent to pick it up).
  in-progress:
    # No on_enter trigger — the claiming worker owns this stage entirely.
    transitions: [review, ready-to-develop]

  # ── 6. Review ──────────────────────────────────────────────────────────────
  # Code review / QA. A separate human or review agent claims the task.
  # Reviewer approves → \`agentboard move <KEY> done\`.
  # Reviewer requests changes → \`agentboard move <KEY> in-progress\` (or add a comment
  # and the comment → waiting_on_human policy will resume the implementing agent).
  review:
    transitions: [done, in-progress]

  # ── 7. Done ────────────────────────────────────────────────────────────────
  # Terminal state. No transitions out.
  # The project's done_state must be declared as an empty state — no on_enter,
  # no exit, no transitions. Tasks here are archived and counted in metrics.
  done: {}

# ── Adapters ──────────────────────────────────────────────────────────────────
#
# Optional. Remove this section if not using Jira.
#
# adapters.jira: inline adapter seed config for local fixtures.
# In product mode, this belongs in a project integration record configured through UI/API.
#   project:    Jira project key (uppercase). Only issues in this project are synced.
#   status_map: Jira status name (exact string match) → logical state id declared above.
#               Unmapped Jira statuses are recorded as webhook.received events but
#               do not move the task — no silent state drift.
#               This mapping is ALWAYS explicit — inferred workflow mappings break silently
#               when Jira admins rename statuses.
#
# In SaaS/project mode, configure Jira through /ui or the project integration API.
# Store credentials per integration:
#   baseUrl        https://yourorg.atlassian.net
#   email          service account email
#   apiToken       Jira API token (not password)
#   webhookSecret  per-project shared secret for POST /v1/webhooks/jira
#
# Register a Jira Cloud webhook targeting:
#   POST https://<your-server>/v1/webhooks/jira?secret=<webhookSecret>
# Events to subscribe: jira:issue_created, jira:issue_updated, comment_created
adapters:
  jira:
    project: AB
    status_map:
      # Map every Jira status that issues in this project can reach.
      # Rename these strings to match your actual Jira workflow status names exactly.
      "Backlog":             intake
      "Clarify (Business)":  clarify-business
      "Clarify (Tech)":      clarify-technical
      "Ready for Dev":       ready-to-develop
      "In Progress":         in-progress
      "In Review":           review
      "Done":                done
`;

const AGENTS_MD = `# AgentBoard — Shell Agent Cheat-Sheet

Generated by \`agentboard init\`. This file documents the AgentBoard CLI contract
for shell-capable agents (Claude Code, Codex, etc.).

## Environment Variables

| Variable | Description | Default |
|---|---|---|
| \`AGENTBOARD_URL\` | Server base URL | \`http://localhost:4000\` |
| \`AGENTBOARD_TOKEN\` | API bearer token | (none) |
| \`AGENTBOARD_WORKER\` | Worker identity (your agent's name) | OS username |
| \`AGENTBOARD_PROJECT\` | Default project id/slug | (none) |

All can be overridden per-command with \`--url\`, \`--token\`, \`--worker\`, \`--project\`.

## The Claim → Work → Done Loop

This is the fundamental loop for an agent working a queue:

\`\`\`sh
# 1. Claim the next task from the queue (atomic, safe for concurrent agents)
agentboard next --claim --json
# Returns: { task: {...}, context: [...] }  or  null (queue empty)

# 2. Read the context docs — they are the distilled spec, not the raw ticket
agentboard context <KEY> --json

# 3. Do the work. Report progress as comments.
agentboard comment <KEY> "Starting implementation of X"

# 4. Attach artifacts produced during the work
agentboard attach <KEY> ./summary.md --name implementation-summary

# 5. Move to next state or mark done
agentboard move <KEY> review        # hand off to review
agentboard done <KEY>               # move directly to done_state

# If blocked waiting on human input:
# Write a .agentboard/waiting-on-human file in your worktree (runner handles it)
# or post a comment and release the lease:
agentboard release <KEY>
\`\`\`

## All Commands

| Command | Description |
|---|---|
| \`agentboard list [--state <s>] [--mine]\` | List mirrored tasks in the current project |
| \`agentboard next [--column <state>] [--claim] [--ttl <min>]\` | Peek or atomically claim next queued task |
| \`agentboard show <KEY>\` | Task detail + latest runs |
| \`agentboard context <KEY>\` | Print context docs (the distilled spec) |
| \`agentboard claim <KEY> [--ttl <min>]\` | Claim or renew lease on a specific task |
| \`agentboard release <KEY>\` | Release lease on a task |
| \`agentboard move <KEY> <state>\` | Move task to a new state |
| \`agentboard done <KEY> [--output <json>]\` | Move task to done_state |
| \`agentboard comment <KEY> <body...>\` | Add a comment to a task |
| \`agentboard checklist <KEY> <item...>\` | Mark an exit checklist item as checked |
| \`agentboard attach <KEY> <file> [--name <doc-name>]\` | Attach a context doc |
| \`agentboard verify <KEY> [--workflow <name>]\` | Run configured verification and report the result |
| \`agentboard run <KEY> --workflow <name> [--config <json>]\` | Manually trigger a workflow run |
| \`agentboard watch <state> --json\` | Stream events as NDJSON (SSE, reconnects automatically) |
| \`agentboard init [--template software-team]\` | Admin/dev: write agentboard.yaml + this worker cheat-sheet |

## Exit Codes

| Code | Meaning |
|---|---|
| 0 | Success (including empty queue on \`next\`) |
| 1 | Network/unexpected error |
| 2 | Usage error |
| 3 | Not found |
| 4 | Conflict (claim lost, lease held by another worker) |
| 5 | Invalid state transition |
| 6 | Config validation failed |
| 7 | Verification failed |
| 8 | Unauthorized |
| 9 | Forbidden |
| 10 | Lease was expired and another worker claimed first |

## Tips for Agents

- Always use \`--json\` for machine-readable output.
- \`next --claim\` is atomic. If exit code is 0 and JSON has \`empty: true\`, the queue is empty — wait and retry.
- Exit code 4 on \`claim\` or \`next --claim\` means another worker got the task first — try again.
- Exit code 10 on \`claim\` means the previous lease expired and another worker reclaimed it first — refresh with \`next --claim\`.
- Exit code 5 on \`move\` or \`done\` means that transition is not allowed from the current state.
- \`agentboard verify\` exits 0 only when verification passed; missing verification config exits 2, and failed verification exits 7.
- Lease TTL defaults to 60 min. Renew with \`agentboard claim <KEY>\` if your task takes longer.
- Context docs are versioned. Each \`attach\` creates a new version; \`context\` always returns the latest.
- The \`watch\` command streams NDJSON indefinitely and reconnects automatically on drops.
`;

export function registerInit(program: Command): void {
  program
    .command('init')
    .description('Admin/dev: write template YAML and .agents/AGENTS.md worker cheat-sheet')
    .option('--template <name>', 'Template name', 'software-team')
    .action((opts: { template?: string }) => {
      const template = opts.template ?? 'software-team';
      if (template !== 'software-team') {
        process.stderr.write(`Unknown template: ${template}. Available: software-team\n`);
        process.exitCode = 2;
        return;
      }

      const yamlPath = './agentboard.yaml';
      const agentsDir = './.agents';
      const agentsPath = `${agentsDir}/AGENTS.md`;

      if (existsSync(yamlPath)) {
        process.stderr.write(`Error: ${yamlPath} already exists. Remove it first.\n`);
        process.exitCode = 1;
        return;
      }
      if (existsSync(agentsPath)) {
        process.stderr.write(`Error: ${agentsPath} already exists. Remove it first.\n`);
        process.exitCode = 1;
        return;
      }

      writeFileSync(yamlPath, SOFTWARE_TEAM_YAML, 'utf-8');
      mkdirSync(agentsDir, { recursive: true });
      writeFileSync(agentsPath, AGENTS_MD, 'utf-8');

      process.stdout.write(`created ${yamlPath}\n`);
      process.stdout.write(`created ${agentsPath}\n`);
      process.stdout.write(`\nNext steps:\n`);
      process.stdout.write(`  1. Use ${yamlPath} as a project template authoring source\n`);
      process.stdout.write(`  2. Configure AGENTBOARD_PROJECT before running task commands\n`);
    });
}
