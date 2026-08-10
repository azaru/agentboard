# Product-reset runner

The product-reset runner is installed and operated by the customer. AgentBoard
is only the project-scoped control plane: it queues work and returns provider
context, while the runner owns the local agent command, source checkouts, git
credentials, and model/provider credentials.

The pairing flow is intentionally two-stage. An administrator creates a
short-lived one-time code in the project Setup screen. On the customer host,
the runner exchanges that code for a project-scoped `runnerId` and token. The
exchange output is printed once by the CLI and must stay on the customer host;
do not paste it into AgentBoard, commit it, or put it in a URL.

## Pair a runner

Create `runner-product-reset-pairing.yaml` on the customer host. Use the
AgentBoard origin shown in Setup and choose a unique runner key:

```yaml
url: https://agentboard.example.test
runnerKey: customer-runner
runnerName: Customer runner
```

Run the exchange with the code copied from Setup. The code is consumed once and
expires at the time shown in the UI:

```sh
AGENTBOARD_PAIRING_CODE='<ONE_TIME_PAIRING_CODE>' \
  agentboard-product-reset-runner pair ./runner-product-reset-pairing.yaml
```

The command prints JSON containing `runnerId`, `runnerKey`, and
`runnerToken`. Keep that JSON and the token on the customer host. If this
repository is the runner installation, use
`node packages/runner/bin/agentboard-product-reset-runner.js` in place of the
installed `agentboard-product-reset-runner` binary.

## Configure and run

Create `runner-product-reset.yaml` on the same host. The token may stay out of
the file: `AGENTBOARD_TOKEN` is accepted when `token` is omitted.

```yaml
url: https://agentboard.example.test
projectId: <PROJECT_ID>
runnerId: <RUNNER_ID_FROM_PAIR_OUTPUT>
runnerKey: customer-runner
runnerName: Customer runner

# The command and args are an argv invocation, not a shell script.
command: /absolute/path/to/your-agent
args: []

# Keys must match enabled repository mappings in Project Setup. These paths
# stay local and are never sent to AgentBoard.
mappings:
  payments: /absolute/path/to/local/clone/payments
  docs: /absolute/path/to/local/clone/docs
```

The agent command receives the claimed job/context as JSON on stdin and must
write a contract-valid result as JSON on stdout. Keep model/provider secrets in
the agent's local environment or CLI session, never in this config or
AgentBoard.

Start polling after exporting the token returned by pairing:

```sh
export AGENTBOARD_TOKEN='<RUNNER_TOKEN_FROM_PAIR_OUTPUT>'
agentboard-product-reset-runner ./runner-product-reset.yaml
```

The runner verifies each configured checkout before execution, heartbeats its
lease, enforces output/time limits, and never reports local paths in a result.
Register every repository identity and mapping key in Setup before a job needs
it; the corresponding `mappingKey: localPath` entries are the private bridge
between those identities and customer checkouts.
