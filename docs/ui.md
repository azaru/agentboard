# Control-plane UI

**Admin/operator tool, not a task manager.** Litmus test per feature: "does the system admin/operator use this, or someone managing work?" Only the first ships. No create/edit/move/assign, no drag-and-drop — if business can work here, Jira desyncs as source of truth.

MVP: static vanilla HTML/JS served by the server at `/ui` (`packages/server/public/`). No build step, no framework. Token pasted once, kept in `localStorage`, sent as Bearer header from `fetch`.

Views (tabs in one page):
1. **Runs** — table: run id (short), task key, workflow, status (color chip), worker, started/finished, error. Click → output JSON + error detail. Auto-refresh 5s.
2. **Queues / Tasks** — read-only board: one column per logical state with task cards (key, title, claimed_by + lease countdown when claimed). Strictly read-only.
3. **Events** — live tail via `GET /v1/events/stream` (EventSource won't carry headers — pass `?token=` query param, server accepts it for the stream endpoint only) plus initial backfill.
4. **Config** — pretty-printed current board YAML + state machine as a simple list (state → transitions, triggers, queue mode).

Single board assumed (selector if several). Dark, dense, terminal-ish styling; ~no CSS framework.
