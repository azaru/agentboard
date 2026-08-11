# Card: RT-002 — local-repository-context

# Status: @implemented
# MVP repository context; branch/HEAD/clean-state and
# physical-path hardening are explicitly future behavior.

# Actor/capability
# customer-hosted runner with N configured local mappings.

# Evidence:
# - packages/runner/src/product-reset/git.ts:11-84
# - packages/runner/src/product-reset/runner.ts:71-108,149-163
# - packages/runner/src/product-reset/config.ts:244-267
# - packages/contracts/src/product-reset/agent-jobs.ts:120-131
# - packages/runner/src/product-reset/git.test.ts:29-62
# - packages/runner/src/product-reset/runner.test.ts:44-84
# - packages/server/src/productResetWalkingSkeleton.integration.test.ts:361-414
# - .agents/gherkin/gaps/GAP-005-provider-runtime-hardening.feature:59-68

@implemented @boundary_simulated @mvp
Feature: RT-002 Multi-repository local context and Git verification

  Background:
    Given the server claim contains repository identities and mapping keys but no local paths

  Rule: The runner maps every claimed repository to one unique local absolute path
    Scenario: A multi-repository claim is verified read-only
      Given the claim contains mappings for "payments" and "shared"
      And the runner has unique absolute paths for both mapping keys
      When it verifies each mapping with Git before starting the agent
      Then each local root and origin are checked
      And no checkout state is written
      And the runner holds, resolves, and verifies those local paths in customer-host memory, then supplies the local context to the child through stdin/cwd

    Scenario: A missing, duplicate, or unconfigured mapping fails before execution
      Given a claim contains a mapping key absent from local configuration or repeats a key or path
      When the runner resolves the claim mappings
      Then the job fails non-retryably with a generic mapping error
      And no local path is included in the API failure mutation

  Rule: Local Git identity must match the canonical GitHub owner and repository name
    Scenario: Supported GitHub remote forms match case-insensitively
      Given a canonical repository identity for "Acme/Payments"
      And the local origin is an HTTPS, scp-style SSH, or ssh URL for "acme/payments"
      When the runner verifies the origin
      Then the mapping is accepted

    Scenario: A non-GitHub or different repository remote is rejected
      Given the local origin is GitLab or points to another owner or repository
      When the runner verifies the origin
      Then verification fails without contacting a provider or changing the checkout

  Rule: Claim context remains ephemeral and bounded
    Scenario: Context carries N repository identities to the local child
      Given the contract permits up to 100 repository identities and selected Confluence documents
      When a runner starts a valid claim
      Then the runner holds local paths and local checkout/source context in customer-host memory and supplies them to the local child through stdin/cwd
      And structured AgentBoard API payloads for durable jobs, evidence, and DTOs never include a local path or local source body
      And free-form result strings are not proven sanitized by this boundary
      And complete/fail mutations send only bounded structured results or generic errors back to AgentBoard

    Scenario: A Git command times out, exceeds output, or exits non-zero
      Given a local repository cannot answer the root or origin command
      When verification reaches its configured bounded Git process
      Then the mapping fails with a generic verification error
      And the agent command is not started

    @gap @boundary_simulated
    Scenario: The current verifier checks that a Git root exists but not that it equals localPath
      Given `git rev-parse --show-toplevel` returns a non-empty root different from the configured localPath spelling
      When `verifyRepositoryMapping` continues to verify the origin
      Then the current implementation accepts the root as available and does not compare the returned root with localPath
      And canonical or physical-path equality remains future hardening documented in GAP-005
