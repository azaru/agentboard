# Card: RT-007 — privacy-and-credentials

# Status: @implemented
# Baseline privacy/encryption; environment allowlisting, path
# canonicalization, and credentialsRef resolution are future hardening.

# Actor/capability
# customer host owns source, local paths, and agent/model credentials; server
# owns only encrypted integration material and metadata.

# Evidence:
# - packages/core/src/projects.ts:209-264,285-363,397-418
# - packages/runner/src/product-reset/process.ts:137-143
# - packages/runner/src/product-reset/runner.ts:155-163,197-245
# - packages/contracts/src/product-reset/agent-jobs.ts:50-53,109-131
# - packages/runner/src/product-reset/runner.test.ts:44-70,119-165
# - packages/adapter-kit/src/index.ts:15-20
# - packages/core/src/credentials.ts:10-58
# - packages/runner/src/product-reset/process.ts:137-143

@implemented @boundary_simulated @mvp
Feature: RT-007 Customer-host privacy and integration credentials

  Background:
    Given Product Reset follows the customer-host boundary from the decision log

  Rule: Inline integration credentials are encrypted and never returned as plaintext DTO fields
    Scenario: An administrator saves inline provider credentials
      Given a project integration is created with inline credentials
      When core persists the integration
      Then it stores encrypted ciphertext, IV, and authentication tag
      And the public integration DTO exposes only hasCredentials

    Scenario: A provider operation lacks usable credentials
      Given an enabled integration has no inline encrypted credentials
      When composition resolves provider credentials for Jira, Confluence, or GitHub
      Then the operation returns a safe forbidden/error result
      And it is not recorded as a successful provider effect

    @boundary_simulated
    Scenario: Missing or invalid credentials encryption keys fail before plaintext persistence
      Given AGENTBOARD_CREDENTIALS_KEY is absent or does not decode to exactly 32 bytes
      When core encrypts or decrypts integration credentials
      Then the operation fails with a ValidationError
      And no plaintext credential DTO is produced

    @boundary_simulated
    Scenario: Corrupt ciphertext or invalid decrypted JSON is rejected
      Given encrypted credentials have a modified ciphertext, tag, IV, or a plaintext payload that is not valid JSON
      When core decrypts the credentials
      Then decryption or JSON parsing fails
      And the provider operation cannot record a successful effect

  Rule: Local source and paths stay on the customer host
    Scenario: A valid claim executes with local context
      Given the claim contains repository identities but no local paths
      When the runner starts the local child
      Then the runner holds, resolves, and verifies local paths and local checkout/source context on the customer host and supplies them to the child through stdin/cwd
      And structured AgentBoard API payloads for durable jobs, evidence, and DTOs contain neither local paths nor local source bodies
      And free-form question, rationale, and error strings are not proven sanitized by this boundary
      And complete/fail API payloads contain no local path

    Scenario: An agent result attempts to exfiltrate a configured local path
      Given a result body contains a configured local path
      When the runner validates the result
      Then completion is rejected and the failure reason is path-free

  Rule: Child environment secrets are bounded at the AgentBoard boundary
    Scenario: Known AgentBoard bootstrap secrets are removed before child spawn
      Given the runner process environment contains AgentBoard token variables
      When the child environment is constructed
      Then those AgentBoard variables are absent

  @gap @future
  Rule: External secret allowlisting remains a future requirement
    Scenario: External secrets are not currently allowlisted
      Given the runner environment contains an arbitrary provider or model secret
      When the child environment is constructed
      Then current behavior copies it because only three AgentBoard names are deleted
      And the target hardening behavior is to use an explicit safe allowlist
