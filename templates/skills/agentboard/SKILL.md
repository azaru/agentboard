---
name: agentboard
description: Pull and complete the next assigned AgentBoard task (or a specific task key) using the `agentboard` CLI. Use when the user wants to work on their next ticket, pick up queued work, "grab the next AgentBoard task", or resume a specific task by key. Claims the task, loads its context/spec, guides implementation in the repo, and reports completion — humans and agents are interchangeable workers.
---

# Work an AgentBoard task (attended mode)

This skill is the **attended runner**: a human + their coding agent pull one task into the
current session, do the work in the repo they already have checked out, and report back. No
daemon, no MCP server, no background process — just the `agentboard` CLI invoked from the shell.

## Prerequisites

- The `agentboard` CLI is installed and on PATH.
- Config is present via env or flags: `AGENTBOARD_URL`, `AGENTBOARD_TOKEN`, a worker identity,
  and a project (`AGENTBOARD_PROJECT` or pass `--project <id-or-slug>`). Verify with
  `agentboard list` before starting; if it errors, stop and ask the user to configure the CLI.

## Recipe

1. **Claim the work.**
   - Next queued task: `agentboard next --claim --ttl <minutes>`
   - A specific task: `agentboard claim <KEY> --ttl <minutes>` then `agentboard context <KEY>`
   - Exit `0`: claimed or queue empty (`--json` has `empty: true`).
   - Exit `2`: CLI usage/config issue such as missing project.
   - Exit `4`: task is currently claimed by another worker.
   - Exit `8`/`9`: unauthorized/forbidden; stop and fix credentials or project scope.
   - Exit `10`: an expired lease was reclaimed by another worker first; refresh with `next --claim`.
   - **Pick a generous `--ttl`** — longer than you expect the work to take (e.g. 180). The lease
     is a safety net, not a clock to babysit. See "Lease" below.
   - `next --claim` prints the task (title, description, state) **and its context docs**. If you
     claimed by key, read the context with `agentboard context <KEY>`.

2. **Treat the context docs as the spec.** They are the distilled requirements (e.g.
   `refined-spec.md`, `tech-spec.md`, acceptance criteria). Implement to satisfy them — do not
   invent scope beyond what they state.

3. **If the spec is ambiguous or blocked, do NOT guess.** Ask the user directly (they are in the
   session). Optionally record the open question: `agentboard comment <KEY> "…"`.
   - Exit `0`: comment recorded.
   - Exit `3`: task not found; refresh task state.
   - Exit `8`/`9`: stop and fix credentials or project scope.

4. **Do the work in the repo** using your normal flow: implement, run tests/verification, commit
   with a clear message, and push the branch. **In attended mode you handle git yourself** — the
   CLI does not commit or push.

5. **Report verification before pushing/opening a PR.**
   - Run `agentboard verify <KEY>` from the repo root. If the runner config has multiple
     workflows, pass `--workflow <name>`.
   - Exit `0`: verification passed. Continue.
   - Exit `2`: no verification is configured or the CLI/config is invalid. Do not push/open a PR;
     add `verifyCommand` (or command-based acceptance criteria) and rerun verify.
   - Exit `7`: verification failed. Do not push/open a PR; fix the issue and rerun verify.
   - Any other non-zero exit: CLI/config/API error. Stop and surface the error.

6. **Open the PR as usual** (`gh pr create` or your host's flow). AgentBoard's `github_prs`
   webhook moves the task to `review` automatically when the PR opens — you do not report the
   branch manually. The server can still block the `review` transition if no green verification
   was reported for a workflow that gates review. (If this project's workflow expects an explicit transition instead, use
   `agentboard move <KEY> <state>`.)

7. **Finish or hand off.**
   - Mark complete (move to the done state): `agentboard done <KEY>`
   - Can't complete / handing the task back to the queue: `agentboard release <KEY>`
   - Exit `0`: state/lease updated.
   - Exit `4`: release rejected because the task is no longer leased by this worker.
   - Exit `5`: requested workflow transition is not allowed; inspect `agentboard show <KEY>`.

## Lease (claiming) — what you do and don't manage

- **The server arbitrates ownership** (atomic claim). You never decide who owns a task; you only
  hold a lease on what you claimed.
- **You choose the lease duration** with `--ttl`, and **you may renew** by re-running
  `agentboard claim <KEY> --ttl <minutes>`.
- **Easy path: long TTL, zero refresh.** Choose a TTL longer than the work and never renew.
  Renewing only matters for unattended runs that might outlast their lease — not for attended
  work where you finish or release in the same session.

## Don't

- Don't fabricate results or bypass the spec / acceptance criteria.
- Don't move a task to a state the workflow doesn't allow (the server will reject it).
- Don't run a background loop or heartbeat — this is single-task, attended work.
