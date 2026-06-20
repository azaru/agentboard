# Jira Cloud adapter

First adapter: many customers already live in Jira, and AgentBoard should orchestrate agents around that existing workflow instead of replacing it. **Jira Cloud only** — no Data Center. Near-unidirectional sync: Jira → core for state; core → Jira only comments. The core never moves Jira cards in the MVP (full bidirectional sync is 80% of the pain; wait for traction).

## Config

SaaS model: Jira configuration is a **project integration** stored in Postgres and managed through UI/API. The user selects an AgentBoard project, connects Jira, chooses a Jira project key, and maps Jira statuses to AgentBoard logical states.

The project integration record uses provider `jira` and provider-specific config such as:

```json
{
  "projectKey": "AB",
  "statusMap": {
    "Ready for Dev": "ready-to-develop"
  }
}
```

Credentials are stored separately from `config`, encrypted at rest, and are write-only through UI/API:

```json
{
  "baseUrl": "https://yourorg.atlassian.net",
  "email": "agent@example.com",
  "apiToken": "<jira-api-token>",
  "webhookSecret": "<per-project-webhook-secret>"
}
```

`projectKey` is the Jira project key visible in issue ids such as `AB-123`; it is not an API key.

The webhook adapter resolves `project_integrations` first. Transitional fallback still reads adapter config from the workflow DSL:

```yaml
adapters:
  jira:
    project: AB                    # Jira project key
    status_map:                    # Jira status name → logical state (explicit, demanded at onboarding; never inferred)
      "Ready for Dev": ready-to-develop
```

Legacy DSL fallback can still use process-wide env vars for old local setups, but SaaS/project integrations must use per-integration credentials. Customer Jira API tokens and webhook secrets must not live in server `.env`.

## Inbound: webhook → core events

Endpoint `POST /v1/webhooks/jira?secret=<WEBHOOK_SECRET>` (constant-time compare; 401 on mismatch). Register a Jira webhook for `jira:issue_created`, `jira:issue_updated`, `jira:issue_deleted`, `comment_created`. AgentBoard resolves the Jira project key in the payload to a `jira` project integration, then compares the query secret against that integration's `credentials.webhookSecret`.

Pipeline (the pattern): `external_event → normalize → core_event → policy → action`.

1. **Idempotency first**: insert `(provider='jira', delivery_id)` into `processed_webhooks`; conflict → 200 `{ duplicate: true }`, stop. `delivery_id` = `webhookEvent + issue.id + (comment.id | changelog.id | updated-timestamp)`.
2. Resolve project: issue project key → configured AgentBoard project integration. Legacy fallback resolves a board whose `adapters.jira.project` matches. No match → 200 ignored.
3. `issue_created` → create mirrored task (`external_provider='jira'`, `external_id=issue.key`, state from `status_map[issue.fields.status.name]` or project initial_state; description = ADF flattened to plain text).
4. `issue_updated` with status change → map via `status_map`; unmapped status → record `webhook.received` event, no move. Mapped → move task (this fires the trigger policy exactly like a CLI move; dedup key protects re-deliveries). Unknown task (created before AgentBoard) → create it, then move.
5. `jira:issue_deleted` → mark the mirrored task as externally deleted. This is a soft-delete: normal task lists and the UI hide it, while events/runs/comments/context remain available for audit.
6. `comment_created` → skip if the comment body starts with the marker `[agentboard]` (our own echo); otherwise add comment (`author = jira display name`, `external_id = comment.id` — unique constraint dedups). This can resume `waiting_on_human` runs via the core policy.

Manual sync (`POST /v1/projects/:id/integrations/:integrationId/sync`, or the UI `Sync Jira` button) reconciles the same delete semantics even when local webhooks cannot reach `localhost`: Jira issues missing from the remote search result are soft-deleted locally.

All webhook responses are 200 (Jira retries non-2xx; we never want retry storms), with `{ ok, action }` body for the audit log.

## Outbound: comments only

When a comment is created via the API on a Jira-linked task and the author isn't the Jira adapter itself, the server posts it to Jira: `POST /rest/api/3/issue/{key}/comment`, body prefixed `[agentboard] <author>:` (the marker that prevents echo loops). Auth uses that integration's encrypted `baseUrl`, `email`, and `apiToken`. Failure to mirror logs a `comment.mirror_failed` event but never fails the original request.

Agent questions thus land as Jira comments where business already lives; their replies come back through the webhook and wake the waiting run. Business never needs to open AgentBoard.
