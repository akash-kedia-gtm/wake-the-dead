# Wake the Dead

A GTM signal engine that combines Attio deal history with hiring, funding and news to show which closed-lost deals are worth revisiting and why.

CRM ingestion reads the RelayPilot demo batch from Attio. The signal providers and question answering still use deterministic demo logic. PostgreSQL holds the files privately behind a server-only RPC. Their paths follow the future private GitHub wiki layout.

| Function | Routes | Responsibility |
| --- | --- | --- |
| `crm-import` | `POST /`, `POST /attio/preview` | Import new or changed Attio snapshots or verify read access to the demo batch. |
| `signals-and-wiki` | `POST /start`, `POST /process` | Start a collection run, process up to five queue messages and publish the wiki after all checks finish. |
| `wiki-and-questions` | `GET /index`, `GET /companies/:id`, `POST /ask` | Serve the published wiki and answer supported queries using saved rule decisions. |

The CRM and signal schedules check daily at 02:00 and 03:00 UTC, respectively. The database runs the import every 14 days and starts signal collection every 7 days. The worker checks for ready messages each minute and calls the Edge Function only when work is available. A queue message is archived in the same database transaction that saves its output. A collection failure is recorded after three attempts. If publishing fails, the last successful wiki remains available.

The Attio importer writes `raw/crm/` snapshots and the company brain. It retains older snapshots and stops monitoring companies that leave the Lost set. Signal processing writes `raw/signals/` files and publishes one page per company with `wiki/index.md`. The two raw source histories are separate.

Each function has an unauthenticated `GET /health` endpoint returning just its name and mode. All data routes require the server-side `x-wtd-token`. The token is generated during database setup and stored in Supabase Vault. A future web frontend should call the data routes through its authenticated server instead of exposing this token to the browser.

## Supabase setup

Apply both migrations and deploy the three functions with the repository's configuration. In a fresh project, set `wtd.settings.project_url` to the project origin from the dashboard. The scheduled jobs start dispatching once this setting is present. With Attio configured, the SQL editor can call `wtd.invoke_edge('crm-import', '{"force":true}')` for a manual import. Read the HTTP response before starting a signal run.

To check the answer route from SQL, use `select wtd.invoke_edge('wiki-and-questions/ask', '{"question":"Should we revisit AsterCloud?"}');`. Read the status and body in `net._http_response` with the returned request ID.

## Attio connection preview

Create a workspace access token in Attio with `record_permission:read`, `object_configuration:read`, and `note:read`. Save it as `ATTIO_API_TOKEN` in the project's Edge Function Secrets.

An authorized `POST /functions/v1/crm-import/attio/preview` reads the RelayPilot demo batch and returns counts for Lost deals, linked companies and contacts, deal and contact notes, and the seller's company brain. The preview persists no data. The scheduled `POST /` route uses the same validated snapshot for import. Only the demo batch is in scope.
