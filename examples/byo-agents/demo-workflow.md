# BYO Agent Demo Workflow

Use the same AgentBoard workflow key, for example `implement`, and create two
runs for the same task with different agent profiles:

```sh
node packages/cli/bin/agentboard.js tasks run --project <project> <task-key> implement --agent-profile codex-cli
node packages/cli/bin/agentboard.js tasks run --project <project> <task-key> implement --agent-profile claude-code
```

With `agentExecutors.codex-cli` and `agentExecutors.claude-code` configured in
the runner, only the profile changes in AgentBoard. The local runner selects the
matching command, writes the same context contract, runs the same verify command,
and records `output.selected_agent_executor`.

For CI without provider credentials, point one executor key at a compatible stub
that reads `$AGENTBOARD_CONTEXT_FILE`, writes `.agentboard/artifacts/demo.md`,
and exits `0`. At least one manual validation should use a real CLI such as
Codex CLI or Claude Code before promoting a recipe.
