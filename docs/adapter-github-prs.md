# GitHub PRs adapter

Priority adapter after Jira. This adapter is for pull requests, not GitHub Issues.

## Config

SaaS model: GitHub PR configuration is a **project integration** stored in Postgres and managed through UI/API. The user selects an AgentBoard project, connects a GitHub installation, and then configures one or more repositories. PR event/state maps belong to each repository config, not to project creation.

The project integration record uses provider `github_prs` and provider-specific config such as:

```json
{
  "repositories": [
    {
      "repository": "acme/api",
      "title": "Backend API",
      "url": "https://github.com/acme/api",
      "description": "Main backend service",
      "stateMap": {
        "opened": "in-progress",
        "ready_for_review": "review",
        "merged": "done",
        "closed": "done"
      }
    },
    {
      "repository": "acme/web",
      "title": "Web App",
      "url": "https://github.com/acme/web",
      "description": "Customer-facing UI",
      "stateMap": {
        "opened": "in-progress",
        "ready_for_review": "review",
        "merged": "done",
        "closed": "done"
      }
    }
  ]
}
```

Credentials are stored separately from `config`, encrypted at rest, and are write-only through UI/API:

```json
{
  "token": "<github-token-or-installation-token>",
  "webhookSecret": "<per-repository-webhook-secret>"
}
```

Tokens and webhook secrets must not live in `config` or in server `.env`; every customer/project/repository can have different credentials.

## Intended Behavior

Inbound GitHub webhook events should follow the same pattern as Jira:

`external_event -> normalize -> core_event -> policy -> action`

Expected first event set:

- `pull_request.opened`
- `pull_request.reopened`
- `pull_request.ready_for_review`
- `pull_request.closed` with `merged=true`
- PR comments/review comments that can resume `waiting_on_human` runs

The adapter should create or update canonical mirrored tasks with `external_provider='github_prs'` and `external_id` set to a stable PR identifier such as `<owner>/<repo>#<number>`.

## Current Status

The `project_integrations` storage/API supports `github_prs` configuration, and the webhook adapter is implemented at `POST /v1/webhooks/github/prs`.

The adapter resolves `repository.full_name` to an enabled `github_prs` integration and repository entry, validates `X-Hub-Signature-256` with that integration's `credentials.webhookSecret`, and mirrors AgentBoard comments back to the PR using that integration's `credentials.token`. The legacy single-repository shape `{ repository, stateMap }` is still accepted for transition.
