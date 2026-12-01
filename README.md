# Wake the Dead

A GTM signal engine that combines Attio deal history with hiring, funding and news to show which closed-lost deals are worth revisiting and why.

Browse the [demo index](index.md) for 40 company pages and links to the redacted CRM and signal inputs. This snapshot shows the results of a demo run with synthetic deals and public signal sources.

CRM ingestion reads the RelayPilot demo batch from Attio. Question answering and wiki synthesis use deterministic rules. PostgreSQL stores sources in `wtd.raw` and published Markdown in `wtd.wiki`, both behind a server-only RPC. The fictional Attio domains are skipped during live signal collection.

| Function | Routes | Responsibility |
| --- | --- | --- |
| `crm-import` | `POST /`, `POST /attio/preview` | Import new or changed Attio snapshots or verify read access to the demo batch. |
| `signals-and-wiki` | `POST /start`, `POST /build`, `POST /preview`, `POST /process` | Collect signals and publish through the existing queue, rebuild from stored sources, or preview searches for one company. |
| `wiki-and-questions` | `GET /index`, `GET /companies/:id`, `GET /signals/:kind`, `GET /threads/run-history`, `GET /gaps`, `GET /resolve?ref=…`, `POST /ask`, `POST /feedback` | Read wiki pages, answer from sources and accept reports of wrong answers. |

The CRM and signal schedules check daily at 02:00 and 03:00 UTC, respectively. The database runs the import every 14 days and starts signal collection every 7 days. The worker checks for ready messages each minute and calls the Edge Function only when work is available. A queue message is archived in the same database transaction that saves its output. A collection failure is recorded after three attempts. If publishing fails, the last successful wiki remains available.

The Attio importer writes `raw/crm/` snapshots and the company brain. It retains older snapshots and stops monitoring companies that leave the Lost set. Signal processing writes `raw/signals/` records. The wiki builds one company page with a synthesis per deal, an index with a cross-company shortlist, three signal indexes (`funding.md`, `news.md`, `hiring.md`), one `threads/run-history.md` and `gaps.md`.

Each function has an unauthenticated `GET /health` endpoint returning just its name and mode. All data routes require the server-side `x-wtd-token`. The token is generated during database setup and stored in Supabase Vault. A future web frontend should call the data routes through its authenticated server instead of exposing this token to the browser.

## Signal provider

Tavily Search is the initial provider for live hiring, funding, and news checks. Its adapter calls `POST https://api.tavily.com/search` using `TAVILY_API_KEY` from Supabase Edge Function Secrets.

The weekly worker passes company name, domain, and signal type to the selected adapter. Each adapter owns its endpoint, credentials, and response mapping. It returns the same signal check format to the worker, including status and dated evidence with source URLs when available. The worker records which provider performed each check. To switch providers, implement and select a new adapter while reusing the weekly queue, signal storage, and wiki publishing logic.

The adapter runs one basic search per signal for each eligible domain. Funding and news look back 30 days. The raw evidence file records up to five search results per signal, with bounded excerpts, and the wiki uses the best result that passes the evidence rules. Published dates from search results are labeled as source dates. Fictional domains and unfinished provider setup are recorded as skipped checks. An HTTP or response failure is recorded for that signal.

To smoke-test the live connection, send an authenticated `POST /preview` with `{"name":"Intercom","domain":"intercom.com"}`. This runs three searches and returns their statuses, source candidates, and qualifying evidence. The preview leaves the database and weekly schedule untouched.

## Supabase setup

Apply the migrations and deploy the three functions with the repository's configuration. In a fresh project, set `wtd.settings.project_url` to the project origin from the dashboard. The scheduled jobs start dispatching once this setting is present. With Attio configured, the SQL editor can call `wtd.invoke_edge('crm-import', '{"force":true}')` for a manual import. Read the HTTP response before starting a signal run.

To check the answer route from SQL, use `select wtd.invoke_edge('wiki-and-questions/ask', '{"question":"Should we revisit AsterCloud?"}');`. Read the status and body in `net._http_response` with the returned request ID.

## Wiki rebuild and feedback

`select wtd.invoke_edge('signals-and-wiki/build');` queues a rebuild from the latest stored CRM and previously published signal sources. The rebuild doesn't advance the weekly schedule or create new raw snapshots. The existing queue worker publishes when ready.

Submit `POST /feedback` with the original `question` and `answer`. Add an `expectedAnswer` if known, plus optional `sources` and a `note`. For retrieval errors, include a `route` with `companyId`, optional `dealId` and `intent` (`recommendation`, `loss_reason` or `blocker_status`). The next build replays the question and resolves a gap when the answer computed from the new wiki matches the expected answer. Verified routing corrections apply to future repeats of the question. Unsupported reports stay open.

## Evidence links

`wiki/index.md` gives one linked summary for each retrieval page. `GET /index` includes those same entries in `directory` as `title`, `path`, and `summary`, plus `priorities` for the shortlist.

Deal sections cite the specific CRM deal and related call and deal notes. Notes link back to the deals that cite them. The index, signal pages and run history link to the relevant company or deal sections.

The question API returns the same internal references under `sources`. Pass a reference through `encodeURIComponent` as the `ref` query parameter of `GET /resolve` on `wiki-and-questions`, using the server token. The resolver can return a single deal, note, signal check, or run section. Raw note responses include backlinks to their wiki note and deal sections. References use the stored source snapshot ID so evidence remains tied to the version cited.

## Attio connection preview

Create a workspace access token in Attio with `record_permission:read`, `object_configuration:read`, and `note:read`. Save it as `ATTIO_API_TOKEN` in the project's Edge Function Secrets.

An authorized `POST /functions/v1/crm-import/attio/preview` reads the RelayPilot demo batch and returns counts for Lost deals, linked companies and contacts, deal and contact notes, and the seller's company brain. The preview persists no data. The scheduled `POST /` route uses the same validated snapshot for import. Only the demo batch is in scope.
