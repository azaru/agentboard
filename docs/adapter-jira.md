# Jira Cloud adapter

First adapter (business lives in Jira; GitHub-first would brand this a dev tool). **Jira Cloud only** — no Data Center. Near-unidirectional sync: Jira → core for state; core → Jira only comments. The core never moves Jira cards in the MVP (full bidirectional sync is 80% of the pain; wait for traction).

## Config

Per-board, in the DSL:

```yaml
adapters:
  jira:
    project: AB                    # Jira project key
    status_map:                    # Jira status name → logical state (explicit, demanded at onboarding; never inferred)
      "Ready for Dev": ready-to-develop
```

Server env: `JIRA_BASE_URL` (https://yourorg.atlassian.net), `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_WEBHOOK_SECRET`.

## Inbound: webhook → core events

Endpoint `POST /v1/webhooks/jira?secret=<JIRA_WEBHOOK_SECRET>` (constant-time compare; 401 on mismatch). Register a Jira webhook for `jira:issue_created`, `jira:issue_updated`, `comment_created`.

Pipeline (the pattern): `external_event → normalize → core_event → policy → action`.

1. **Idempotency first**: insert `(provider='jira', delivery_id)` into `processed_webhooks`; conflict → 200 `{ duplicate: true }`, stop. `delivery_id` = `webhookEvent + issue.id + (comment.id | changelog.id | updated-timestamp)`.
2. Resolve board: issue project key → board whose `adapters.jira.project` matches. No board → 200 ignored.
3. `issue_created` → create task (`external_provider='jira'`, `external_id=issue.key`, state from `status_map[issue.fields.status.name]` or board initial_state; description = ADF flattened to plain text).
4. `issue_updated` with status change → map via `status_map`; unmapped status → record `webhook.received` event, no move. Mapped → move task (this fires the trigger policy exactly like a CLI move; dedup key protects re-deliveries). Unknown task (created before AgentBoard) → create it, then move.
5. `comment_created` → skip if the comment body starts with the marker `[agentboard]` (our own echo); otherwise add comment (`author = jira display name`, `external_id = comment.id` — unique constraint dedups). This can resume `waiting_on_human` runs via the core policy.

All webhook responses are 200 (Jira retries non-2xx; we never want retry storms), with `{ ok, action }` body for the audit log.

## Outbound: comments only

When a comment is created via the API on a Jira-linked task and the author isn't the Jira adapter itself, the server posts it to Jira: `POST /rest/api/3/issue/{key}/comment`, body prefixed `[agentboard] <author>:` (the marker that prevents echo loops). Auth: basic `JIRA_EMAIL:JIRA_API_TOKEN`. Failure to mirror logs a `comment.mirror_failed` event but never fails the original request.

Agent questions thus land as Jira comments where business already lives; their replies come back through the webhook and wake the waiting run. Business never needs to open AgentBoard.
