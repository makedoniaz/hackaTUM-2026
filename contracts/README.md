# contracts/

Shared interfaces between teams/components (API and WebSocket message schemas, data models).
Change only via a dedicated ticket labelled `contracts`, and comment on the issue so the other team sees it.

## Files
- [`api_and_ws.md`](./api_and_ws.md) — WebSocket (`ws://localhost:8000/ws/session`) and Caregiver REST API (`http://localhost:8000/api/...`) contracts.
- [`schema.sql`](./schema.sql) — SQLite DDL (`profiles`, `photos`, `facts`, `pending_updates`, `links`).
- [`ws_messages.schema.json`](./ws_messages.schema.json) — machine-readable JSON Schema for all WebSocket messages.
