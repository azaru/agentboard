# Card: CP-008 — static control-plane delivery and SPA fallback
# Status: @implemented
# Evidence:
# - packages/server/src/http/static.ts:19-37,40-79,81-133
# - packages/server/src/http/static.test.ts:38-106
# - packages/server/src/app.ts:18-25,46-48,96-98
# - packages/web/src/view-models/router.ts:9-46
@implemented @static @navigation @cache @mvp
Feature: CP-008 static control-plane delivery and SPA fallback
  As a browser opening AgentBoard
  I want the built control plane to be served safely below `/ui`
  So that deep links work without exposing files or caching mutable entry state

  Background:
    Given the server is configured to serve a valid built web root
    And the static boundary is mounted below `/ui`

  Rule: The UI entry point and built files have canonical HTTP behavior

    Scenario: The UI root redirects to its canonical slash URL
      Given the browser requests `GET /ui`
      When the static UI boundary handles the request
      Then it returns 302 with `Location: /ui/`

    Scenario: The SPA entry point is served without caching
      Given `index.html` exists in the configured UI root
      When the browser requests `GET /ui/`
      Then it returns 200 with the built entry document
      And `Cache-Control` is `no-store`

    Scenario: Existing UI files support GET and HEAD
      Given a concrete file exists below the configured UI root
      When the browser requests `GET` or `HEAD /ui/<file>`
      Then the static boundary returns the file through the static plugin
      And content types, ranges and conditional requests remain delegated to that plugin

  Rule: SPA navigation falls back only for safe extensionless paths

    Scenario: An extensionless deep link returns the SPA entry point
      Given `/ui/projects/project-1/collaborative-edits/session-1` is not a concrete file
      When the browser requests that deep link with GET or HEAD
      Then the response is 200 with `index.html`
      And the entry response uses `Cache-Control: no-store`

    Scenario: A missing asset is not mistaken for an SPA route
      Given `/ui/assets/missing.js` does not exist
      When the browser requests the missing asset
      Then the response is 404
      And it does not return `index.html`

    Scenario: Encoded traversal is rejected before file serving
      Given a UI path contains an absolute, dot, dot-dot, malformed-encoded or NUL segment
      When the browser requests the path
      Then the response is 404
      And no file outside the configured UI root is served

  Rule: Cache policy distinguishes immutable assets from mutable entry state

    Scenario: A content-hashed asset is cacheable
      Given an asset under `/ui/assets/` has a filename hash of at least eight characters
      When the browser requests the asset
      Then it returns 200 when present
      And `Cache-Control` is `public, max-age=31536000, immutable`

    Scenario: An unhashed UI file is not long-term cached
      Given a UI file is not `index.html` and does not match the content-hash convention
      When the browser requests the file
      Then the response uses `Cache-Control: no-store`

  Rule: A missing build fails startup explicitly

    Scenario: The server starts without a valid web build
      Given the configured UI root is absent, not a directory, or lacks a file `index.html`
      When static UI registration runs during server startup
      Then startup throws an explicit missing-or-invalid-web-build error
      And the server does not silently serve a legacy UI
