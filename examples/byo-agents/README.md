# BYO Agent Runner Contract

AgentBoard runs agents through a shell contract. Core stores project workflows,
agent profiles, context snapshots, artifacts, and verification results. The
customer runner owns local commands, credentials, git auth, and installed CLIs.

## Environment

Every agent command runs in a fresh git worktree with these variables:

- `AGENTBOARD_URL`: control plane URL.
- `AGENTBOARD_TOKEN`: worker API token from `runner.yaml` or the environment.
- `AGENTBOARD_WORKER`: runner identity.
- `AGENTBOARD_TASK`: project-local task key.
- `AGENTBOARD_RUN`: run id.
- `AGENTBOARD_CONTEXT_FILE`: absolute path to `.agentboard/context.md`.
- `AGENTBOARD_WORKFLOW_CONFIG`: JSON workflow config snapshot.
- `AGENTBOARD_AGENT_PROFILE`: JSON agent profile snapshot.
- `AGENTBOARD_COMMAND_SOURCE`: `workflow` or `agent_executor`.
- `AGENTBOARD_AGENT_EXECUTOR_KEY`: profile `executorKey` when it selected the command.
- `AGENTBOARD_REPO_KEY`, `AGENTBOARD_REPO_PATH`, `AGENTBOARD_REPO_REASON`: selected repo audit trail.

## Files

The runner writes:

- `.agentboard/context.md`: task, conversation, previous runs, docs, selected evidence, workflow config, and profile snapshot.
- `.agentboard/context/<doc-name>`: individual context documents.
- `.agentboard/context/acceptance.json`: acceptance criteria when present.

When a workflow enables `repo_context`, `.agentboard/context.md` also includes a
bounded runner-local `## Repo context` section with read-only tree/root-file
evidence from declared repos. The runner reports per-repo hashes plus a combined
`repo_context_hash`; the server does not receive local git credentials or clone
paths.

The agent may write:

- `.agentboard/artifacts/*`: text or Markdown artifacts attached to the run.
- `.agentboard/usage.json`: optional usage report with tokens, cost, latency, and source.
- `.agentboard/waiting-on-human`: a question for humans. If present, the runner finishes the run as `waiting_on_human`.

The agent must not commit or push. The runner owns git, verify, commit, push, and PR opening.

## Mutation Policy

Each runner workflow has a `mutationPolicy`:

- `code`: implementation mode. A successful run may be committed and pushed by
  the runner after verify passes.
- `artifacts_only`: clarification/spec mode. The runner accepts changes only
  under `.agentboard/artifacts/`, `.agentboard/usage.json`, and
  `.agentboard/waiting-on-human`; it never commits, pushes, or reports `head`.
- `readonly`: inspection mode. The runner accepts only its own context files and
  `.agentboard/waiting-on-human`.

`clarify` defaults to `artifacts_only`; other workflows default to `code`.

## Verification Trust

Verify results are `self_reported` by default: the authenticated runner says what
it ran and whether it passed. Enterprise projects can require attested verify by
setting `policy_gates.verify_trust: attested` in the project workflow. In that
mode a green self-reported verify does not satisfy the policy gate.

To produce attested verify, configure the runner with a local HMAC key:

```yaml
verificationAttestation:
  keyId: runner-prod-1
  secret: ${AGENTBOARD_VERIFY_ATTESTATION_SECRET}
```

Configure the server with matching keys:

```sh
AGENTBOARD_VERIFY_ATTESTATION_KEYS='{"runner-prod-1":"shared-secret"}'
```

The server stores `payload.trust` on `workflow.verify_passed/failed` events and
marks a result `attested` only after signature validation.

## Exit Codes

- `0`: agent finished its work. The runner then runs `verifyCommand` and acceptance command checks when configured.
- Non-zero: run fails unless `.agentboard/waiting-on-human` exists.
- Timeout or shutdown: runner marks the run failed and kills the process group.

## Acceptance And Verify

`acceptance.json` uses schema version `2` for repo-scoped checks. Schema version
`1` artifacts are still accepted for existing tasks.

```json
{
  "schemaVersion": 2,
  "criteria": [
    {
      "id": "unit-tests",
      "description": "Relevant unit tests pass",
      "repo": "api",
      "cwd": ".",
      "scope": "service",
      "check": { "type": "command", "command": "pnpm install --frozen-lockfile --offline && pnpm test:unit" }
    }
  ]
}
```

The runner executes command checks from the worktree after the main
`verifyCommand`. Checks for the selected repo may set a relative `cwd`; unknown
repos, non-selected repos, or `cwd` values that escape the repo fail clearly.
Manual and test-selector checks are reported as skipped and do not block.

## Usage

Agents can report usage by writing `.agentboard/usage.json`:

```json
{
  "tokens": { "input": 1000, "output": 500, "total": 1500 },
  "cost": { "amount": 0.12, "currency": "USD" },
  "latencyMs": 4200,
  "source": "codex-cli"
}
```

The runner sends this as `usage`; core persists it at `run.output.usage` and
emits `run.usage_reported`. If no usage is reported, metrics keep usage fields
at `null` or zero as appropriate.

## Profiles And Commands

Profiles are project data. Commands are local runner data:

```yaml
workflows:
  clarify:
    command: ./scripts/agentboard-default-agent
    mutationPolicy: artifacts_only
  implement:
    command: ./scripts/agentboard-default-agent
    mutationPolicy: code
    verifyCommand: pnpm install --frozen-lockfile --offline && pnpm test

agentExecutors:
  codex-cli:
    command: codex exec --cd "$PWD" "$(cat "$AGENTBOARD_CONTEXT_FILE")"
  claude-code:
    command: claude -p --permission-mode acceptEdits "$(cat "$AGENTBOARD_CONTEXT_FILE")"
```

When the run profile snapshot has `executorKey: codex-cli`, the runner uses
`agentExecutors.codex-cli.command` for the same `implement` workflow. Without a
matching local command, it falls back to `workflows.implement.command`.

The runner's `git.baseBranch` controls both sides of the implementation flow:
before creating a worktree it fetches `remote/baseBranch` and cuts the branch
from that ref, then it reports the same base branch so the PR opens against it.
When `baseBranch` is omitted, the runner keeps the previous local default-branch
detection.

Profiles can also declare `capabilities[]`, and workflows can route by simple
task type:

```yaml
states:
  ready:
    on_enter:
      run_workflow: implement
      agent_profile: codex-cli
      agent_profile_routing:
        fallback_agent_profile: codex-cli
        rules:
          - task_type: bug
            agent_profile: claude-code
          - task_types: [feature, enhancement]
            agent_profile: cursor-cli
```

`task_type` is read from `workflow_config.task_type` when present; otherwise the
resolver uses simple title/description inference such as `Bug:` or `Feature:`.

## Recipes

- `runner.claude-code.yaml`
- `runner.codex-cli.yaml`
- `runner.cursor-cli.yaml`
- `runner.openhands.yaml`

These files are examples. Keep provider credentials in the local CLI or
environment, not in the control plane.

Known differences:

- Claude Code and Codex CLI are commonly used as direct non-interactive CLIs.
- Cursor CLI naming varies by installation; adapt `cursor-agent` to the local binary if needed.
- OpenHands can be installed as a local CLI or container wrapper; keep that wrapper behind `agentExecutors.openhands.command`.
- AgentBoard does not normalize provider-specific flags. The only stable contract is the shell environment and `.agentboard/*` files above.
