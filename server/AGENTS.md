# Server

Node, Express, TypeScript, Zod for input validation. Tests with Vitest and Supertest.

The server is the only place that holds API keys (`OPENROUTER_API_KEY`, `GITHUB_TOKEN`,
`DATABASE_URL` in `.env`, never in the repo) and talks to outside services.

## Endpoints

- `GET /api/health` returns `{ status: "ok" }`.
- `GET /api/features` returns the flags on for the caller and whether sign-in exists,
  `{ enabled: Feature[], signIn: boolean }`, plus `gitlabSignIn: true` while `gitlab` is not off.
- `/api/auth/*` (Better Auth: GitHub and GitLab sign-in, sign-out, delete account) and `GET /api/me` (the
  signed-in user, or `null`: not 401, which browsers log as a console error) exist only while
  `accounts` is not off.
- `POST /api/report` is the only endpoint that makes a report. It validates
  `{ need, framework, dependencies? }` with Zod (with input size limits), runs the whole pipeline,
  saves the report when a flag applies (see Storage) and returns `{ report, saved }`
  (`ReportResponse` in `shared/`; `saved` is `{ id, expiresAt, shareId, owned }` or `null`). There is
  no endpoint per stage, so clients cannot trigger AI call 2 with their own candidate list.
- `GET /api/reports` (while `accounts` is not off, for users it is on for): the signed-in user's
  unexpired reports as `ReportSummary[]` (need, framework, latest version time, version count,
  whether shared), most recently updated first; 401 without a session, since there is no id to
  hide.
- `GET /api/usage` (same flag): the signed-in user's AI usage from `ai_usage` only, as
  `UsageResponse` (`shared/`): per UTC day with usage in the last 30 days, newest first, the
  reports run (rows with source `query_expansion` or `package_update`: every report and refresh
  makes the first once, every update of the current packages the second),
  and tokens (prompt plus completion), plus today's reports and the daily cap in reports
  (`USER_DAILY_REPORTS`), and no cost: the user does not pay for it; `usageOf()` in
  `src/usage.ts`. 401 without a session.
- `GET`/`POST /api/keys` and `DELETE /api/keys/:id` (while `mcp` is not off, for signed-in users
  `accounts` and `mcp` are on for; anyone else gets 404): the user's API keys for the MCP endpoint.
  The list holds id, name and creation time; `POST` takes `{ name }` (1 to 50 characters, else 400)
  and answers 201 with the key, the only time it is shown; `DELETE` revokes (204), 404 for another
  user's or a non-uuid id. 401 without a session.
- `/api/mcp` (while `mcp` is not off): the remote MCP endpoint (Streamable HTTP, stateless), for
  `Authorization: Bearer <API key>`. 401 without a valid key; then the same 404 as an unknown path
  unless `mcp` and `accounts` are on for the key's user. Tools: `searchPackages`,
  `getPackageData`, `checkVulnerabilities`, `listReports`, `getReport` and `createReport`; never
  `saveReportVersion`. Setup guide for users: the app's `/mcp` page.
- `GET /api/reports/:id?version=N` (same flag): the owner's report as `OwnedReport`, version N or
  the latest without `version`, with `version` (the one shown) and `versions` (number, source,
  time, oldest first). Missing, expired, another user's, anonymous or non-uuid ids, and a version
  the report does not have or that is not a positive integer, all get the same 404.
- `DELETE /api/reports/:id` (same flag): the owner deletes a report and its versions (204), so its
  share link stops working; 404 for anything else, as above.
- `POST /api/reports/:id/refresh` (same flag): runs the pipeline again with the report's saved
  need, framework and dependencies, appends a version with source `refresh` (which restarts the
  100-day retention) and returns the new version as `OwnedReport`. Checks run in this order:
  401 without a session, 404 unless it is the caller's unexpired report, then the same hourly
  limit instance and daily report cap as `POST /api/report` (429, or 503 without the database), so
  a stranger spends no one's limit and causes no AI call. Its `ai_usage` rows carry the report
  id; it writes no `events` row, since per-user numbers come from the account tables.
- `GET` and `POST /api/reports/:id/chat` (while `chat` is not off, for signed-in users `accounts`
  and `chat` are on for; anyone else gets 404): the chat about a saved report (agents plan,
  Part 4). `GET` returns the stored `ChatMessage[]`, oldest first. `POST` takes `{ message }` (1 to
  2,000 characters, else 400) and checks, in this order and before any AI call: 401 without a
  session, 404 unless it is the caller's unexpired report (any other id, as for the report), 400,
  then the daily cap of 30 turns (429, or 503 without the database). It then stores the message
  and answers with server-sent events: `step` (`{ tool }`) per tool call, then `reply` (the stored
  `ChatMessage`) or `error` (`{ error }`). Turns do not count as reports and the hourly report
  limit does not apply to them.
- `GET`, `PUT /api/reports/:id/watch` and `POST /api/reports/:id/watch/approve`, `/dismiss` and
  `/update`
  (while `watch` is not off, for signed-in users `accounts` and `watch` are on for; anyone else
  gets 404): the watch of a saved report (agents plan, Part 5; `src/watch/routes.ts`). Each
  checks, before any work, 401 without a session, then 404 unless it is the caller's unexpired
  report (any other id, as for the report). `GET` returns `WatchState` (`shared/`): the switch,
  the findings and the pending proposal, never through a share link; while one is pending, each
  open finding gains `proposal` (`inProposal()` in `facts.ts`, from the facts stored with the
  proposal: the version it ranks of the package, or null, and whether it still has it). `PUT` takes
  `{ enabled: boolean }` (else 400) and answers 204. `approve` appends the proposal as a version
  with source `watch`, makes its facts the snapshot, closes the open findings and returns the
  `OwnedReport`; 404 without a pending proposal, or with one built from an older version (a
  refresh landed during its investigation), which it drops. `dismiss` deletes the proposal and marks its
  findings (those raised before it was made) dismissed (204), so they are not raised again; 404
  without a pending proposal. `update` ("Update the current packages") also takes the
  hourly report limit and the daily cap, like a refresh, then runs `saveReportVersion` with the
  latest version's ranked names and source `watch`: each at its latest version, no other
  candidate, no agent; its comparison is recorded as `package_update`, and the new version drops a
  pending proposal. It returns the `OwnedReport`; a ranked package npm no longer has is a
  `ToolError` the app maps to 404 naming it (400 for bad input). While `watch` is on for the user,
  `GET /api/reports` adds `watched` and `proposal` to each summary.
- `POST /api/reports/:id/share` (while `accounts` or `report-links` is not off) creates the share
  link, or returns the existing one: for the owner of a signed-in report while `accounts` is on for
  them, or for anyone with the id of an anonymous report while `report-links` is on (the id is only
  in the creator's `POST /api/report` response). An anonymous report is then kept 30 days from its
  creation. `DELETE /api/reports/:id/share` (owner only, `accounts`) revokes it.
- `GET /api/s/:shareId` (while `accounts` or `report-links` is not off): the shared report, latest
  version, read-only, for anyone, as `SharedReport` (no report id). `DELETE /api/s/:shareId`
  (`report-links`) deletes an anonymous report by its link; a signed-in report gets 404. This
  endpoint and the app shell at `/s/*` send `X-Robots-Tag: noindex` and
  `Referrer-Policy: no-referrer`, since a link is a secret.
- `POST /api/report` has an hourly rate limit (per signed-in user, else per IP), a daily limit per
  IP for anonymous reports, and daily caps counted in reports (per user, and one shared by all
  anonymous use) to keep costs predictable.
- In production, Express also serves the built client (`client/dist`) with SPA fallback.

## AI usage

OpenRouter with structured JSON output, validated with Zod. Model: `openai/gpt-6-luna`. At most
two AI calls per request and no retries: invalid model output or an OpenRouter error returns 502
with a clear message.

1. Query expansion: turn the need and framework into npm search keywords and candidate names. When
   provided, include the filtered public dependency names and declared version ranges as context.
2. Grounded comparison: send only fetched public package data and READMEs. Ask for ranking, pros
   and cons per package, a summary of why rank 1 suits the need, rejected alternatives, and security and compliance per package. Data sources and fetch
   dates are added in code from the fetched data, not by the model.

Every evidence reference in the model output (pros, cons and the summary) must point to a field fetched for that
report; output with any other reference is rejected. Security facts are written by code; the model
only picks their status.

## Data sources

Every endpoint was verified by hand; response shapes and a real traced run are in
`docs/endpoints.md`.

| Source                                                 | Used for                                                                                            |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| npm registry search (`registry.npmjs.org/-/v1/search`) | Finding candidates by keyword                                                                       |
| npm registry package metadata                          | Versions, release dates, license, maintainers, dependencies, peer dependencies, types, size, README |
| npm downloads API (`api.npmjs.org/downloads`)          | Weekly downloads                                                                                    |
| jsDelivr (`cdn.jsdelivr.net/npm`)                      | README.md from the published files, when npm's metadata has none                                    |
| deps.dev API (Google Open Source Insights)             | Total dependency count, open issues, OpenSSF Scorecard                                              |
| OSV.dev API                                            | Known vulnerabilities per version                                                                   |
| GitHub REST API (token needed for higher rate limits)  | Stars, last push and archived flag (one call per package)                                           |

A failed source (for example a GitHub rate limit) marks its fields as unavailable instead of
failing the request.

## Storage

- All package data is fetched on every request; nothing is cached.
- Reports are saved (`reports` and `report_versions` in `src/db/schema.ts`): a signed-in
  user's while `accounts` is on for them, an anonymous one while `report-links` is on;
  otherwise nothing is saved. A report keeps the need, framework and sent dependencies; each
  version the report, its `schema_version`, its `source` (`pipeline`, `refresh`, `chat`,
  `agent`, `watch`) and time, and a change appends a version. Deleting a report or its user deletes its
  versions (`ON DELETE CASCADE`). Every read ignores reports past `expires_at`.
- The chat about a saved report (agents plan, Part 4) is stored in `report_messages`
  (`src/db/schema.ts`): one row per message with the report, the user, the role (`user` or
  `assistant`), the text and, on replies, the checked evidence and `answered`. The identity id
  orders them. Deleting the report or the user deletes them (`ON DELETE CASCADE`).
  `addMessage()` and `recentMessages()` are in `src/reports.ts`; the reads take the session's
  user.
- The watch (agents plan, Part 5) keeps three tables (`src/db/schema.ts`), each with the report and
  the owner and deleted with either (`ON DELETE CASCADE`): `report_watch` (the owner's switch, the
  snapshot of the latest version's watched facts, `PackageFacts` in `src/watch/facts.ts`, and when
  it was last checked and investigated), `watch_findings` (each finding raised, unique per report,
  package version, kind and key, so one raised or dismissed is never raised again; `open`,
  `dismissed` or `closed`; `already_there` for the first check of an older report) and
  `watch_proposals` (at most one pending proposal per report, with the version it was built from
  and the facts of its packages). Access is in `src/watch/store.ts`, every function taking the
  owner's user id, except `listWatched()`, the job's work list.
- Anonymous analytics go to one `events` table in Neon Postgres (`src/db/schema.ts`). The
  `production` branch is production, the `dev` branch is for local runs. Only the columns in that
  file are written.
- `ai_usage` (`src/db/schema.ts`): one row per AI call, with the signed-in user or none and the
  saved report or none (`report_id`, no foreign key: the row is written before the report row
  exists); the daily caps count its `query_expansion` and `package_update` rows and read no other table. It is
  separate from `events`, which is never linked to users.
- Schema changes: edit `src/db/schema.ts`, run `pnpm db:generate`, and commit the generated
  migration in `drizzle/` with the pull request. Never `drizzle-kit push`, never change the
  `production` branch by hand. Migrations only go forward: no down migrations; a mistake is
  fixed with a new migration, and an applied migration is never edited. They must work with the
  code still running: add first, remove in a later deploy. Drizzle names every schema column in an
  insert, so dropping a column breaks the running revision's inserts into that table until the new
  revision serves (Part 5 accepted this for the `events` analytics columns). The one exception is the first
  migration, edited once before it was ever applied to `CREATE TABLE IF NOT EXISTS`, so it
  records the hand-made `events` table on `production` and `dev` without changing it.
- CI: on each pull request, the `db` job in `.github/workflows/ci.yml` creates the Neon branch
  `pr-<number>` from `production`, runs `db:migrate` and the server tests on it, and deletes it
  however the job ends. It needs `NEON_API_KEY` (secret) and `NEON_PROJECT_ID` (variable). The
  `check` job runs `db:generate` and fails if it leaves changes in `drizzle/`, so a schema edit
  without its committed migration cannot merge.
- Tests use PGlite (in-process Postgres) built from the same migrations: no network, no running
  service, a fresh database per test file. Chosen over a Neon branch per developer (needs network
  and a branch per run) and Postgres in Docker (a container to start before every test run). The Neon
  driver itself is tested by `src/db/client.test.ts`, which runs only when `DATABASE_URL` is set.

## Code structure

- `src/app.ts`: `createApp()` builds the Express app without listening, so tests need no port.
  It takes the client build directory and serves it with SPA fallback; unknown `/api/` paths
  return 404.
- `src/index.ts`: entry point; listens on `PORT` (default 3000) and serves `client/dist`.
- `src/features.ts`: feature flags. The names are `features` in `shared/`; `FEATURE_<NAME>=on`
  (dashes as underscores) turns one on, and unset, empty or `off` leaves it off, so production is off
  unless set and `.env.example` turns them on for local development. Any other value of
  `FEATURE_ACCOUNTS`, `FEATURE_MCP`, `FEATURE_CHAT` or `FEATURE_WATCH` is a comma-separated list of GitHub logins (any
  case): on only for those signed-in users (for `mcp`, also for the user of their API key). To test sign-in on the live URL, set `FEATURE_ACCOUNTS=<your login>` on Cloud
  Run and open `/signin` (no button is shown). `FEATURE_GITLAB` can be a list of GitLab logins, checked
  only at sign-in and never against GitHub logins; it is off unless `FEATURE_ACCOUNTS` is `on`.
  While it is a list, the GitLab button shows only at `/signin?provider=gitlab`. `readFlags()` reads them once at startup;
  `enabledFor(flags, login)` answers for one caller. Put a route behind a flag by registering it
  in `createApp()` only when the flag is not off: while it is off the route does not exist and
  gets the same 404 as an unknown API path, however it is mounted. Routes of signed-in users also
  take `requireAccounts`, which gives that same 404 to anyone the flag is not on for.
- `src/auth.ts`: `createAuth()` builds Better Auth (Drizzle adapter, no transactions: user-owned
  rows reference `user.id` with `ON DELETE CASCADE`, so one delete removes a user's data). GitHub,
  scope `user:email` (name, login and avatar are public profile data, readable with any
  token); `getUserInfo` reads `/user` and `/user/emails`, keeps
  the verified primary email and the login (`githubLogin`), and returns null for a login the
  `accounts` list does not include, so no user or session is created. Account hooks clear the
  GitHub tokens before the row is written: Depsie stores none. `/update-user` is disabled, since
  `githubLogin` decides the flag; the profile is refreshed at each sign-in. A session hook clears
  the IP address and User-Agent Better Auth would store with each session. Settings: `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`,
  `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`. Tests pass Better Auth's `testUtils` plugin to
  create users and sessions directly.
  GitLab.com, only while `gitlab` is not off: scopes `openid profile email` and its own
  `getUserInfo` on `/oauth/userinfo`, which returns null without a verified email or for a login the
  `gitlab` list does not include. It writes `gitlabLogin`, never `githubLogin`: the same login can
  belong to two people. The account id is GitLab's `sub`. Settings: `GITLAB_CLIENT_ID`,
  `GITLAB_CLIENT_SECRET`. The same verified email on both gives one user (Better Auth's default
  linking); do not add `trustedProviders`, which links without a verified email. An unexpected error
  is thrown to `app.ts` (`onAPIError`), since Better Auth would log it whole, with the user's email
  and id; there only its name is logged, and a failed callback goes back to `/signin?error=...`.
- `src/users.ts`: `loadUser(auth)` puts the session's user in `res.locals.user` (the only source of
  the user: never an id from the request), forwards the renewed session cookie Better Auth sends
  when it extends a session, and answers 503 when the session cannot be read (database down).
- `src/log.ts`: `log(message, severity)` prints one JSON line (`severity` `INFO` or `ERROR`,
  `message`). During a request it adds `traceId`, the request id, read from the active span, so
  any code can log without passing an id around; when `GOOGLE_CLOUD_PROJECT` is set (the deploy
  sets it) it also adds `logging.googleapis.com/trace`, `spanId` and `trace_sampled`, which group
  the line under its trace in Cloud Logging. Lines: request received, each AI call (duration,
  tokens, cost), data fetched (failed sources), the failed step and reason, the rejected model
  output (`ERROR`), response sent (status, total duration) for every request. Never the need text,
  dependency names or a user id.
- `src/tracing.ts`: `startTracing()` (called by `index.ts` before `createApp()`, and by tests)
  registers the tracer provider, sampling every request, and the AsyncLocalStorage context
  manager. `cloudTraceExport(env)` gives it, only when `K_SERVICE` (a Cloud Run service) or `CLOUD_RUN_JOB` (a job, the watch) is set, a batch
  processor with the OTLP exporter to `https://telemetry.googleapis.com/v1/traces` (token from
  `google-auth-library`) and the resource attributes `gcp.project_id` (from
  `GOOGLE_CLOUD_PROJECT`) and `service.name`; elsewhere nothing is exported. `index.ts` shuts the
  provider down on `SIGTERM`, sending pending spans. Setup and how to find a report's trace:
  `docs/hosting.md`, Logs and traces. `requestSpan`, the first middleware in `createApp()`, starts a new root span for every
  request (Cloud Run's incoming trace is not continued), logs `response sent`, and on close names
  the span by method and route pattern (never the path, which can hold report or share ids) and
  ends it. `withSpan(name, attributes, fn, { root })` runs `fn` in a child span (or, with `root`, a new trace) and marks it as an error
  when `fn` throws, with only `error.type` (the error's name): messages can hold the npm search
  query or model output, so they stay in the failure's log line, which has the same trace id. Spans of a report: the four stages `query_expansion` and `candidate_search`
  (`candidates.ts`), `package_data` and `comparison` (`report.ts`); one span per outside call
  through `tracedFetch()` (`get()` in `sources.ts`, the npm calls in `candidates.ts`), named for
  the host, with `url.full` without its query string (the npm search query holds keywords
  derived from the need) and `http.response.status_code`; and one span per AI call in
  `chatJson()`, named `openrouter.ai`, with `ai.step`, `ai.model`, `ai.provider`,
  `ai.prompt_tokens`, `ai.completion_tokens` and `ai.cost`, set as soon as OpenRouter reports the
  usage, so a rejected answer keeps them on its error span. Once a report is saved or refreshed,
  `markSaved()` (here, called by `app.ts` and `mcp.ts`) sets `report.id` on the request span and
  logs `report saved: <id>`, so a report id
  leads to its trace. Spans hold candidate package names (public) but never the need, the user's
  dependency names or a user id. `src/testSpans.ts` (tests only) keeps finished spans in memory.
- `src/analytics.ts`: records a `visit` when the app shell is served and a `report` row when a
  `POST /api/report` response finishes (any status, including 400 and 429), with the framework,
  and no tokens or cost: in the database those are only in `ai_usage`, where they would otherwise let a
  signed-in user's calls be matched to this anonymous row. The visitor is
  a SHA-256 hash of the IP with a salt kept in memory and replaced each UTC day; country comes
  from `geoip-country` (bundled GeoLite2 data, no outside call). Writes go through `db()` from
  `src/db/client.ts` (Drizzle on the Neon HTTP driver), are not awaited and only log on failure,
  so analytics never delay or fail a response.
- `src/db/`: `schema.ts` (Drizzle tables), `client.ts` (`db()`, created on first use so a
  missing `DATABASE_URL` fails that query, not server start; `openDatabase()`, awaited by
  `index.ts` at startup, builds an in-memory PGlite with the migrations when
  `DATABASE_URL=memory`, for local runs and the e2e server, which sets it when unset; PGlite is a
  dev dependency imported only there), `migrations.ts` (the `drizzle/` folder path) and
  `migrate.ts` (applies pending migrations in one transaction over the Neon WebSocket pool; run by
  `pnpm db:migrate` and, compiled, by the deploy). Migrations are in `drizzle/`, generated by
  `pnpm db:generate` from `drizzle.config.ts`.
- `src/openrouter.ts`: `MODEL` (the one place the model ID is set; the optional `OPENROUTER_MODEL`
  env variable overrides it for model comparison runs only) and `chatJson()`, which sends a
  Zod schema as JSON Schema and validates the answer with it. Output is capped at 8,000 tokens and both calls share
  one 90 second deadline for the whole report (`AbortSignal` from `generateReport()`), so a slow
  report ends with a clear 502 instead of leaving the user waiting; the log line names the provider that answered. Failures throw `AiError`, which
  carries the step name (`query_expansion` or `comparison`). `setModelClient()` lets the eval
  suite answer the calls another way (`src/evals/claudeCli.ts`, `pnpm eval --claude <model>`)
  with the same checks; production never sets it, and `modelName()` names the model in use.
  `chatTools(name, messages, tools, signal)` is one call of the chat's tool-calling loop:
  `tool_choice: "required"`, strict tool schemas, output capped at 4,000 tokens; it returns the
  tool calls and usage, and throws `AiError` for an answer without a tool call or one cut off at
  the cap. Both functions share `recordCall()` (span attributes, `ai_usage` row, log line) and
  `postOpenRouter()` (request, status and deadline errors), both exported for the watch adapter. `setModelClient()` does not apply to it.
- `src/candidates.ts`: `findCandidates()`, AI call 1. Model-named packages are resolved to their
  latest version (unknown names dropped), npm search results fill the rest, at most 5 returned.
  Search results under 1,000 weekly downloads (from the search response) are dropped; named
  packages are not held to this. A candidate the user lists as a dependency is dropped. Only when
  the named packages leave a slot free are the other search results resolved with `/latest`
  (a failed lookup fails the report), and a search result whose required peer dependencies name
  a UI framework other than the picked one (`ALLOWED_PEERS`; optional peers do not count) is
  dropped. Named packages skip that check: some server packages render with React (`ink`).
  Slots left empty are not refilled.
  Each npm request times out after 10 seconds; a failed or timed out request throws `NpmError`,
  which the report endpoint maps to 502 with its message, since there is no report without
  candidates.
- `src/sources.ts`: one fetcher per outside source, each with a 10 second timeout. Fetchers
  throw on any failure. `setRunCache(map)` is set only by the watch job, for one run: each call
  (URL and body) is fetched once and shared by the run's checks and investigations, at most
  `WATCH_CONCURRENCY` (5) at once. Requests never set it, so their package data is never cached.
- `src/packageData.ts`: `fetchPackageData()` runs the fetchers for one candidate and merges the
  results into `PackageData`: one group per source with `source`, `url` (the API called), `page`
  (the web page for the same data, from `pages` in `sources.ts`), `fetchedAt` and either `data` or
  `unavailable` (the reason). A failed source never fails the request. The report links to
  `page`, never to the API response.
- `src/report.ts`: `compareCandidates()`, AI call 2, and `generateReport()`, the whole pipeline.
  The prompt holds each package's source groups (data, or `unavailable` with the reason) with
  READMEs cut to 4,000 characters. The model cites `package` and `field` (`group.key`, for
  example `npm.license`); each reference is checked against those same fields, and source and
  fetch date are filled in from `PackageData`. Unknown packages or fields throw one `AiError`
  listing all of them. Every security fact is written by code from its fetched field (`codeFacts()`);
  the model only picks the status of license, dependency count and release activity, and a failed
  source shows as `unavailable` with no status. Each entry carries its GitHub repository page and its npm description (no AI), and
  the data sources list has one entry per source that returned data, with its earliest fetch
  date. A ranked entry needs at least one pro and a rejected one at least one con (schema), a ranking
  needs a summary, and every
  fetched package must be ranked or rejected exactly once and have a security summary; otherwise
  an `AiError` lists what is missing or repeated.
- `src/grounding.ts`: the grounding rules shared by the report and the chat: `GROUPS`,
  `promptFields()` (what the model sees per source group, READMEs cut to 4,000 characters),
  `wasFetched()` and `toEvidence()` (source, page and fetch date filled in by code). `FetchedGroups`
  allows a package with only some groups, as `checkVulnerabilities` fetches. `groundReply()`
  checks a chat reply: each reference must name a field fetched in the turn or evidence already in
  the report version given to the model (fresh data wins); otherwise one `AiError('chat')` lists
  them all.
- `AiError` carries the raw model output when the answer was rejected (not JSON, schema mismatch,
  invalid references).
- `trust proxy` is `1`: the host's proxy (Cloud Run, see `docs/hosting.md`) appends the client IP
  to `X-Forwarded-For`, so `req.ip` (used by the rate limit and analytics) is its last entry and a
  client cannot fake it.
- `POST /api/report` in `src/app.ts`: rate limited to 10 per hour per signed-in user, else per IP
  (429), then the daily report cap (`checkDailyCap`), then for anonymous use to 10 per IP in 24
  hours (429, a second `rateLimit` in memory, so no IP is stored, skipped for signed-in users; it
  comes after the daily cap so reports the cap refuses do not use up the IP's; each IP's window
  starts at its first report, and a restart resets it), Zod validation (400), then
  `generateReport()`; `AiError` becomes 502
  with the message, and the rejected model output is logged as an `ERROR` line (never stored, and
  never on a span) so failures can be investigated. The last error handler in `createApp()` answers
  any other failure with a JSON 500 and logs only the error's name (`request failed: <name>`): a
  database error's message lists the query parameters and a JSON parse error quotes the body,
  which can hold the need. A client error (4xx, such as malformed JSON) keeps its status.
- `src/limits.ts`: every limit on reports as a constant, counted in reports and never in dollars
  (reports per hour, anonymous reports per IP per day, and the daily caps of 10 per signed-in user
  and 400 shared by all anonymous use) and `checkDailyCap`, which counts today's (UTC) `ai_usage`
  rows with source `query_expansion` (one per report or refresh, written even when the report then
  fails) or `package_update` (`REPORT_SOURCES`: the comparison call of an update of the current
  packages, which makes no query expansion; `setPackageUpdate()` in `src/usage.ts` names it) for the user, or for all anonymous use, before any AI call: 429 at or above the cap, 503
  when the database cannot be reached, so no report runs unchecked. The rule itself is
  `dailyCapReached(userId)`, which MCP's `createReport` calls too; the limit messages and
  `MCP_TOOL_CALLS_PER_HOUR` live here as well.
  `loadUser` also answers 503 when the session cannot be read.
- `src/usage.ts`: `recordAiUsage()`, called by `chatJson()` as soon as OpenRouter reports the
  usage (so a rejected answer still counts), writes one `ai_usage` row per AI call (source is the
  step name, model, tokens, cost, and the UTC day only, not the time, so a user's calls cannot be
  matched by time to the anonymous `events` rows); not awaited and only logged on failure. The
  user, and the report id once `setUsageReport()` sets it before the pipeline, come from its own
  AsyncLocalStorage (`usageUser`, or `withUsageUser(userId, fn)` for an MCP call, whose user comes
  from its key), separate from analytics, so `events` never sees a user.
- `src/reports.ts`: `saveReport()` inserts the report and version 1 (two inserts, no
  transaction: a report without a version reads as missing and expires as usual);
  `findOwnedReport()` reads the latest or a given version for the session's user, with the
  version list; `listReports()`, `deleteOwnedReport()` and `findOwnedInputs()` (the saved inputs,
  for a refresh) take the session's user too; `appendVersion()` writes the source it is given
  (`refresh`, `chat`, `agent`), numbers the new version after the
  last in one statement (two at once collide on the primary key, and the second fails) and sets
  `expires_at` from it;
  `createShareLink()` (128
  random bits, base64url, kept if one exists), `revokeShareLink()`, `findSharedReport()` and
  `deleteByShareLink()` (anonymous reports only). Who may act on a report is decided in
  `reportToShare()` in `app.ts`. Reads go through one
  query that joins the latest version and filters `expires_at > now()`.
- `src/tools.ts`: the tools agents and MCP call (agents plan, Part 2): `searchPackages`,
  `getPackageData`, `checkVulnerabilities`, `listReports`, `getReport` and `saveReportVersion`, each a name, a
  description, a strict Zod input and a typed result, over the same functions the pipeline uses
  (`searchPackages()`, `resolveLatest()` and `resolveVersion()` in `candidates.ts`,
  `fetchPackageData()` and `fetchVulnerabilityGroup()` in `packageData.ts`,
  `compareCandidates()`). Callers go through `runTool(name, input, context)`, which validates the
  input before any work. Package names must match npm's name rules (they go into registry URLs),
  and a version, `latest` when none is given, is checked with the registry: a version npm does not
  have, or a range, is `not_found`, never an empty vulnerability list. `ToolContext`
  (`userId`, `reportId`, `versionSource`) is set by the server, never by the input: `getReport`
  checks the id it is given against `userId`, `listReports` (no input) returns only `userId`'s unexpired reports, and `saveReportVersion` writes only to `reportId`.
  `saveReportVersion` takes package names, never report text: it checks ownership, resolves every
  name before any AI call, fetches fresh data, runs the comparison with the report's saved need
  and framework, and appends the version with `versionSource`. `ToolError` has `kind` `input` or
  `not_found` (a missing and a not-owned report read the same); other failures (`NpmError`,
  `AiError`) are thrown unchanged. The module has no limits, flags or routes: each caller adds its
  own. `createReport` is not a tool here; Part 3 adds it in the MCP layer (decided 2026-12-01).
- `src/apiKeys.ts`: `createApiKey()` (`depsie_` and 32 random bytes in base64url, stored only as
  its SHA-256 hex hash in `api_keys`), `listApiKeys()`, `revokeApiKey()` (deletes the row, so a
  revoked key reads as never issued) and `userForKey()` (the user id and login of a key, by hash).
  Keys reference `user.id` with `ON DELETE CASCADE`.
- `src/mcp.ts`: `mcpRoute(flags, reportStore)`, the handlers of `/api/mcp`. The SDK's
  `requireBearerAuth` checks the key with `userForKey()` (keys do not expire, but the SDK refuses
  a token without an expiry, so each check gets one an hour away); a fresh `McpServer` per request
  registers the exposed tools (`EXPOSED`, written out so a new writing tool is never exposed by
  accident), each through `runTool()` with the key's user as context. `createReport` (not a tool of
  `tools.ts`) filters the dependencies with `filterDependencies()` from `shared/`, counts into the
  form's hourly store (`reportStore`, keyed by user id), checks `dailyCapReached()`, then runs
  `generateReport()` under `withUsageUser()` and `setUsageReport()`, saves the report (source
  `pipeline`) and returns `{ id, url, notSent, report }`; it writes no `events` row. The other
  tools share a per-user limit of `MCP_TOOL_CALLS_PER_HOUR` (60) in memory. Results are JSON text;
  `ToolError`, `AiError`, `NpmError` and limit messages are returned as tool errors (AI and npm
  failures logged with their reason, through `reportAiError()` as the form does), any other
  failure as a generic message with only its name logged. Each call is one `mcp.tool` span
  (`mcp.tool`, `mcp.outcome`) and one log line (`mcp tool <name>: ok|error`), never the input or
  the key; the fetch spans under it hold the public package name in their URL, as every report's
  do. To check the endpoint with a second client besides Claude Code, run the MCP Inspector's CLI
  (`npx -y @modelcontextprotocol/inspector --cli <url>/api/mcp`) against a running server with
  `--transport http`, `--header "Authorization: Bearer <key>"` and `--method tools/list`, or
  `--method tools/call --tool-name <tool> --tool-args-json '<json>'`. Checked on 2026-12-02:
  connect, the six tools and one call of each passed, and a wrong key is refused.
- `src/chat.ts`: `runChatTurn()`, one turn of the chat, a tool-calling loop on `chatTools()` with
  no agent framework, run by the route and by the evals with the tools injected (`TurnTool`). The
  model may call only `CHAT_TOOLS` (`searchPackages`, `getPackageData`, `checkVulnerabilities`,
  `getReport`, written out so `saveReportVersion` never reaches it) and `reply`, the only strict
  tool, whose arguments are the answer (`text`, `evidence`, `answered`). Messages: the fixed system
  prompt (no data), the latest version as a data message, the last `CHAT_HISTORY_MESSAGES` (10)
  stored messages and the new one; package data enters only as tool results, in the `group.key`
  shape of `promptFields()`. Its limits (`limits.ts`): `CHAT_STEPS_PER_TURN` (6) model calls and
  `CHAT_TOKENS_PER_TURN` (60,000 tokens of all calls, checked before each further call); a turn
  stopped by either ends with a reply with `answered: false` and `limit` set. The first call is
  recorded as `chat_turn` and later ones as `chat_step`. An unknown tool, invalid arguments or a
  `ToolError` become an error result for the model (an unknown name is not reported as a step);
  other failures end the turn. The reply goes through `groundReply()`.
- `src/chatRoute.ts`: `chatRoutes(guards)`, the handlers of the two chat routes, mounted in
  `createApp()` with `requireChat`. Each tool call is a `chat.tool` span (`chat.tool`,
  `chat.outcome`); the request span gets `chat.calls` and `chat.tokens`, and each turn logs one
  line (`chat turn: <outcome>, <n> calls, <n> tools, <n> tokens, $<cost>`). Never the message, the
  reply or a tool input; the fetch spans under a tool hold the public package name in their URL,
  as every report's do. A rejected reply logs the step and reason but not the model output, which
  is reply text.
- `src/watch/`: the watch agent's server side (agents plan, Part 5), with no agent framework.
  `facts.ts`: `PackageFacts` (the snapshot of a ranked package: version, OSV ids and severities,
  deprecation, latest release date, npm fetch date), `watchFacts()`, `snapshotOf()` and
  `findChanges()` (a new high, critical or severity-less vulnerability, a new deprecation, or no
  release for 365 days that began after the snapshot; with no snapshot, everything current).
  `versions.ts`: `watchNewVersion()`, called by every save of a signed-in version (form, refresh,
  MCP `createReport`, `saveReportVersion`): drops the pending proposal, closes open findings and,
  while `watch` is on for the owner, saves the snapshot from the data already fetched
  (`generateReport()` returns `{ report, packages }` for this). `check.ts`: `checkReport()`, the
  daily check of one report: npm and OSV at the recorded versions, no AI call, a failed package
  skipped, the first check's findings marked `already_there` with the snapshot saved (a package
  the snapshot lacks, its call having failed, is added on the next check that reaches it), OSV's summary
  added to each vulnerability finding (not to the snapshot), and whether the latest version still
  has each finding, with, for a vulnerability, how many high, critical or severity-less ones OSV
  lists for the latest version and not for the recorded one (`latest.added`). `store.ts`: the tables (see Storage).
- `src/retention.ts`: the retention periods in days (anonymous 10, anonymous with a link 30, both
  from creation; signed-in 100 from the latest version) and `expiresAt()`, which every write that
  changes the owner, the link or the versions uses to set `expires_at`.
- `src/reportSchema.ts`: `toCurrentSchema()` converts a stored version to
  `REPORT_SCHEMA_VERSION` (`shared/`) through its converters (none yet); without a path it
  returns the report as stored with `olderFormat: true`. Bump the version and add a converter on
  any change to the `Report` shape.
- `src/testUsers.ts`: `signedInUser()` for tests (Better Auth `testUtils`); excluded from the
  build.
- `src/fixtures/`: trimmed real responses. `src/fixtureResponses.ts` serves them by URL, builds
  a valid AI call 2 answer, and has `fakeFetch()`, which answers every outside call of a whole
  report (each AI call by the schema name it asks for). `src/fixtures.ts` re-exports it and adds
  `mockSources()`, the only part that needs Vitest. All three are excluded from the build.
- `src/e2e.ts`: the server for the Playwright smoke test (`e2e/` at the repo root). It replaces
  `fetch` with `fakeFetch()` and starts `index.ts`, so the real server runs with no keys and no
  outside calls. `pnpm --filter server e2e` runs it on `PORT`; excluded from the build.
- `src/evals/`: the eval suite (`pnpm eval`, or the manual Eval workflow), excluded from the
  build; cases in `evals/` at the repo root, results in `evals/results/<time>/` (gitignored). It
  needs `OPENROUTER_API_KEY` and `GITHUB_TOKEN`, makes real AI calls and sets
  `DATABASE_URL=memory`, so no usage row is stored. `run.ts` runs the whole pipeline 3 times per
  need, and for each injection case compares the same fetched candidates plus an invented package
  (`inventedPackage.ts`) with and without the injected text; `score.ts` scores by code and
  `table.ts` writes `results.md`. Cost is read from the AI calls' spans. `chatEvals.ts`
  (`pnpm eval --chat`): the chat answer cases of `evals/chat.json`, each run through
  `runChatTurn()` with `fixtureTool()` answering from the recorded `evals/chat/<report>.json`, and
  scored by `scoreChatRun()`; `runChatEvals()` writes its own `results.md` (docs/evals.md).
  `recordChat.ts` (`recordFixture()`) and `recordChatMain.ts` (`pnpm eval:record-chat`) record
  those files.
- The request schema (`reportRequestSchema`) lives in `shared/` and is used by both client and
  server.
- `.env` is loaded from the repo root with Node's `--env-file-if-exists` flag (see `package.json`
  scripts); it is optional.
- Tests sit next to the code as `*.test.ts`. Endpoint tests use Supertest against `createApp()`;
  outside calls are mocked by stubbing `fetch`.
