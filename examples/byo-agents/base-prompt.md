# AgentBoard Agent Prompt

Read `$AGENTBOARD_CONTEXT_FILE` completely before changing files.

Work only in the current worktree. Use the task, workflow config, agent profile,
context documents, and context evidence from `.agentboard/context.md` as the
source of truth.

Write useful run artifacts under `.agentboard/artifacts/`. If the task is
blocked, write one concise question to `.agentboard/waiting-on-human` and exit.

Do not commit, push, open pull requests, or mark verification as passed. The
runner owns verify, git, and PR side effects.
