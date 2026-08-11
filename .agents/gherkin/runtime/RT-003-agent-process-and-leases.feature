# Card: RT-003 — agent-process-and-leases

# Status: @implemented
# The runner and core enforce lease ownership and result
# primitive; execution delivery reconciliation remains a documented gap.

# Actor/capability
# paired runner starts a customer-local agent for a collaborative_edit stage or
# execution/implementation stage.

# Evidence:
# - packages/runner/src/product-reset/process.ts:26-51,53-134
# - packages/runner/src/product-reset/runner.ts:49-86,111-205,207-245
# - packages/core/src/product-reset/infra/pg/agentJobs.ts:181-320
# - packages/core/src/product-reset/application/productResetService.ts:490-518
# - packages/contracts/src/product-reset/agent-jobs.ts:66-86,139-169
# - packages/runner/src/product-reset/process.test.ts:11-49
# - packages/runner/src/product-reset/runner.test.ts:86-215
# - packages/api-client/src/http.ts:27-75
# - .agents/gherkin/gaps/GAP-005-provider-runtime-hardening.feature:43-68

@implemented @boundary_simulated @mvp
Feature: RT-003 Bounded agent process, leases, fencing, and typed results

  Background:
    Given a worker has claimed a Product Reset job with an owner, fence token, and expiry

  Rule: The child process is direct, bounded, and customer-local
    Scenario: A valid agent receives claim context through stdin
      Given a configured command and arguments
      When the runner starts the child
      Then it uses spawn with shell false and a local working directory
      And it sends the job, ephemeral context, and repository mappings as JSON stdin

    Scenario: Timeout, cancellation, non-zero exit, or output overflow terminates the process safely
      Given the child exceeds its timeout or stdout/stderr limit, is cancelled, or exits non-zero
      When the runner observes the process result
      Then the process group is terminated with grace and forced kill fallback
      And the runner sends a bounded generic failure reason without stdout, stderr, or local paths

  Rule: Heartbeats extend the current lease and every mutation is fenced
    Scenario: A long-running child completes with its latest lease
      Given the first lease has fencing token "fence-1"
      When a heartbeat succeeds with replacement token "fence-2" before the child exits
      Then the completion request uses "fence-2"

    Scenario: A heartbeat loses its fence while the child is running
      Given the provider rejects a job heartbeat as stale
      When the runner receives the rejection
      Then it aborts the child
      And it returns lease_lost without calling complete or fail

    Scenario: Shutdown while the runner still owns the lease is retryable
      Given the runner receives SIGINT or SIGTERM during execution
      When the child is cancelled before completion
      Then the runner reports a retryable failure using the current lease

  Rule: Agent stdout is a strict primitive-specific JSON result
    Scenario: Collaborative and execution results are accepted for their matching primitive
      Given a collaborative job returns a question or proposal, or an execution job returns execution_completed or execution_failed
      When stdout is parsed and the lease is still valid
      Then the result schema and primitive match are accepted and completion is fenced

    Scenario: Invalid JSON, a local path, or a cross-primitive result is rejected
      Given stdout is malformed, includes a configured local path, or returns a question for an execution job
      When the runner validates the result
      Then it fails without completing the job

    @boundary_simulated
    Scenario: stderr is truncated and an already-aborted signal does not spawn a child
      Given a child writes more stderr than maxStderrBytes or the AbortSignal is already aborted
      When `spawnArgv` starts or evaluates the bounded process
      Then stderr is capped and an output-limit termination is requested for a noisy child
      And an already-aborted invocation returns cancelled without spawning a child

    @boundary_simulated
    Scenario: Process-group termination has a direct-child fallback
      Given a running child reaches timeout, cancellation, or an output limit
      When the runner sends SIGTERM and then the grace-period SIGKILL
      Then it first attempts to terminate the detached process group
      And it falls back to terminating the child directly if group signalling fails

    @boundary_simulated
    Scenario: The current child environment removes only AgentBoard bootstrap variables
      Given the runner environment contains AgentBoard token variables and arbitrary provider or model secrets
      When the child environment is constructed
      Then AGENTBOARD_TOKEN, AGENTBOARD_RUNNER_TOKEN, and AGENTBOARD_PAIRING_CODE are removed
      And arbitrary inherited secrets remain possible under the current implementation
      And explicit environment allowlisting remains future hardening in RT-007 and GAP-005

    @gap @future
    Scenario: The runner API client has no transport deadline of its own
      Given a heartbeat, claim, or completion request remains unresolved
      When the runner awaits `AgentBoardApiTransport.raw`
      Then the current fetch call has no request timeout or AbortSignal deadline
      And bounded transport cancellation and retry policy remain documented in GAP-005

  @gap @future
  Rule: Execution delivery verification and read reconciliation are outside the runner result protocol
    Scenario: A completed delivery needs repository/provider verification
      Given the runner has returned a structurally valid execution delivery
      When an administrator needs verified repository state or a delivery read model
      Then the current runner/core path has no verification or delivery query operation
      And the behavior remains documented in GAP-004
