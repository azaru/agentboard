# Runner

Daemon that executes agent workflows. **The core never executes agents** — it only materializes "this task needs a worker of type X" as a pending run. Runner model = GitHub Actions self-hosted: client code and secrets never touch AgentBoard infra. Managed runners use the exact same interface, registering with their own worker token.

SaaS note: runner config is infrastructure/admin setup, not customer project configuration. Before shared managed runners are production-ready, runner tokens and run polling must be scoped by organization/project/capability so one customer cannot see or claim another customer's work.

## Config (`runner.yaml`)

```yaml
url: http://localhost:4000
token: ab_xxx              # worker-role API key (or env AGENTBOARD_TOKEN)
worker: runner-laptop-1
repo: /path/to/client/repo # git repo to create worktrees from
worktrees: /tmp/agentboard-worktrees
poll_interval_seconds: 5
workflows:
  implement-ticket:
    command: "claude -p --dangerously-skip-permissions 'Implement the task described in $AGENTBOARD_CONTEXT_FILE'"
  clarify:
    command: "claude -p 'Read $AGENTBOARD_CONTEXT_FILE and produce clarification questions or the artifact'"
```

`command` runs through `sh -c` inside the worktree. Unknown workflows in pending runs are skipped (another runner may own them).

## Loop

1. Poll `GET /v1/runs?status=pending` (SSE watch is an optimization, not MVP-required).
2. For each run whose `workflow` is configured: `POST /v1/runs/:id/start` — 409 means another runner won the race; skip.
3. Claim the task lease: `POST /v1/tasks/:key/claim { worker, ttl_seconds: 7200 }`.
4. Prepare isolation: `git worktree add <worktrees>/<task-key>-<run-id8> -b agentboard/<task-key>-<run-id8>` from the repo's default branch. Reuse-safe: unique dir per run.
5. Fetch context (`GET /v1/tasks/:key/context`), write docs to `<worktree>/.agentboard/context/`, plus `context.md` (task title, description, all docs concatenated) — exported as `AGENTBOARD_CONTEXT_FILE`.
6. Exec the workflow command with env: `AGENTBOARD_URL`, `AGENTBOARD_TOKEN`, `AGENTBOARD_WORKER`, `AGENTBOARD_TASK` (key), `AGENTBOARD_RUN`, `AGENTBOARD_CONTEXT_FILE`, `AGENTBOARD_WORKFLOW_CONFIG` (JSON). The agent uses the `agentboard` CLI from inside for comments/attach/done.
7. Report:
   - exit 0 → `POST /v1/runs/:id/finish { worker, status: "succeeded", output: { exit_code, stdout_tail } }`. Task is NOT auto-moved or auto-released — the workflow itself decides (`agentboard done` / `move`); if the agent didn't, release the lease.
   - exit ≠ 0 → `finish { worker, status: "failed", error }`, release lease.
   - If the agent created `.agentboard/waiting-on-human` in the worktree (file containing the question), the runner posts its content as a comment and finishes with `{ worker, status: "waiting_on_human" }` instead. The reply (human comment via Jira/GitHub/Linear/UI/API/CLI, depending on integration setup) triggers a fresh run with accumulated context — the clarification conversation is N short runs.
8. Stdout/stderr tails (last 50 lines each) go in `output` — the per-run audit trail.

After successfully reporting `succeeded` or `waiting_on_human`, the runner removes the run worktree. Failed run worktrees are kept for debugging. Cleanup failures are logged locally and do not change the already reported run result.

Concurrency: `max_parallel` (default 1) runs at a time. Crash safety: leases expire server-side; the task returns to the queue on its own.
