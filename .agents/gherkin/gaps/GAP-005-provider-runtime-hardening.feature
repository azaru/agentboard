# Card: GAP-005 — provider-runtime-hardening
# Status: @gap
# The scenarios are desired hardening behavior; current
# code has the explicitly recorded edge cases below.

# Actor/capability
# runner daemon, provider adapter, outbox worker, and integration credential
# resolver.

# Evidence:
# Evidence of current behavior:
# - packages/adapter-jira/src/productReset.ts:169-201,549-561 (reread then PUT
#   without provider If-Match; HTTP(S) URL accepts query/userinfo/hash)
# - packages/adapter-confluence/src/productReset.ts:214-220 and
#   packages/adapter-confluence/src/client.ts:49-62 (page identity compares
#   origin only; absolute URL helper path is broad)
# - packages/runner/src/product-reset/process.ts:137-143 and
#   packages/runner/src/product-reset/runner.ts:240-245 (partial env scrub and
#   literal path substring check)
# - packages/api-client/src/http.ts:27-48 (fetch has no request timeout)
# - packages/runner/src/product-reset/entrypoint.ts:20-30 (fixed poll and
#   silent catch); packages/server/src/outboxWorker.ts:41-65 (stop does not
#   await in-flight processing)
# - packages/server/src/productResetOutbox.ts:104-123 (protocol-only
#   workspace-link URL validation)
# - packages/core/src/projects.ts:397-418 (credentialsRef is not resolved)

@gap @future @phase_2
Feature: GAP-005 Provider and runner runtime hardening

  Background:
    Given a provider or customer runner is operating inside the Product Reset control plane

  Rule: Jira writes should close the read/put race and constrain workspace URLs
    Scenario: A concurrent Jira update occurs between read and patch
      Given the adapter read a proposal base revision
      When Jira changes before the PUT
      Then the update should use a provider conditional revision/ETag and return a typed conflict without overwriting

    Scenario: A workspace URL contains credentials, query, fragment, or an unsafe host
      Given an outbox payload contains a URL outside the server's canonical workspace origin
      When the Jira link adapter validates it
      Then it should reject it before any remote-link mutation

  Rule: Provider and runner requests should have bounded timeouts, backoff, and observable failures
    Scenario: Jira, Confluence, GitHub, or AgentBoard transport hangs
      Given a provider or control-plane request does not respond within its configured deadline
      When the runtime deadline expires
      Then the operation should abort, classify retryability, and preserve the lease/outbox fence

    Scenario: A daemon sees repeated transient failures
      Given polling or outbox processing encounters repeated network/429/5xx failures
      When retry policy runs
      Then it should use bounded exponential backoff, safe structured telemetry, and no secret-bearing bodies

    Scenario: The outbox worker shuts down while processing a job
      Given SIGTERM arrives during an active outbox operation
      When shutdown starts
      Then the worker should stop new claims, await in-flight work, release the pool, and preserve a recoverable lease

  Rule: Privacy checks should use canonical paths and an explicit child environment allowlist
    Scenario: A result uses an alternate spelling, symlink, encoding, or case variant of a local path
      Given the alternate value resolves to a configured customer path
      When the runner checks result egress
      Then it should reject the result using canonical path comparison

    Scenario: A child process is launched with arbitrary host secrets
      Given the host environment contains model, Jira, GitHub, or other provider secrets
      When the agent process starts
      Then only an explicit safe environment allowlist should be inherited

  Rule: credentialsRef should resolve through an external secret manager
    Scenario: An enabled integration stores only credentialsRef
      Given a configured reference points to an authorized customer secret
      When composition resolves provider credentials
      Then it should retrieve the secret just-in-time without persisting or returning plaintext

    Scenario: A reference is missing, unauthorized, or unavailable
      Given credentialsRef cannot be resolved
      When a provider or outbox operation is attempted
      Then it should fail safely, classify retryability, and never record a successful effect

  Rule: Current runtime boundaries expose the hardening gaps
    @gap
    Scenario: The outbox accepts any absolute HTTP(S) workspace URL
      Given a workspace-link payload contains an absolute HTTP(S) URL with userinfo, query, fragment, or an unapproved host
      When the outbox parser validates the payload
      Then it accepts the URL based on protocol alone
      And the provider adapter may receive it before any future canonical-origin policy

    @gap
    Scenario: An enabled credentialsRef has no resolver
      Given a project integration is enabled with credentialsRef and no encrypted credential material
      When server composition resolves provider credentials
      Then core has no external secret-manager lookup
      And the provider operation fails as unavailable rather than resolving the reference
