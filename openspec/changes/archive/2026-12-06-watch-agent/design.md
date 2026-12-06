# Design

## Context

Requirements are in `specs/report-watch/spec.md` and the deltas; the decisions of 2026-12-06 and the
ADK check are in Part 5 of `docs/plan-agents.md`. What exists:

- `tools.ts` has the read tools behind `runTool()` with a server-set `ToolContext`; `chat.ts`
  shows how tool results reach a model as data in the `group.key` shape of `promptFields()`.
- `compareCandidates()` writes a grounded report from `PackageData[]`; `generateReport()` fetches
  `PackageData` for the candidates but returns only the `Report`.
- `sources.ts` sends every source call through `getJson()`; npm data has `deprecated`,
  `versionReleaseDate` and `releasesLastYear` but not the package's latest release date; OSV
  severity is `database_specific.severity` or `null`.
- `openrouter.ts` keeps `postChat()` and `recordAnswer()` (span attributes, `ai_usage`, log line)
  private. Daily caps count `ai_usage` rows by step name (`query_expansion`, `chat_turn`).
- `depsie-cleanup` is a Cloud Run job on the app image, pointed at a new image by the Promote step
  and `scripts/promote.mjs`. The app `Dockerfile` installs and builds the whole workspace.
- `cloudTraceExport()` exports only when `K_SERVICE` is set, which Cloud Run jobs do not set (they
  set `CLOUD_RUN_JOB`).
- ADK 2.5.0 was checked in a throwaway script: a `BaseLlm` subclass reaches OpenRouter, the tools
  work as `FunctionTool`s, spans go to our tracer provider without content by default, and
  `RunConfig.maxLlmCalls` stops a run with an error event.

## Goals / Non-Goals

**Goals:**

- Checking costs no AI call and no stored package data beyond the snapshot.
- One investigation function that the job and the evals both run, with tools and data injected.
- Every limit, permission and data rule in code; the agent only picks tools and packages.

**Non-Goals:**

- No notification outside Depsie (agents plan, Later).
- No watch through MCP or the chat; no change to the form flow.
- No Agent Runtime (Part 10); no use of ADK's sessions, memory or artifact services (in-memory
  runner only, our own tables are the memory).

## Decisions

### Workspace layout: ADK only in a new `watch/` package

- `server/src/watch/` (no ADK): snapshot and finding logic, the tables' access functions, the
  owner's endpoints, the limit checks. The app imports these.
- `watch/` (new workspace package, depends on `server`, `shared` and `@google/adk` pinned to
  2.5.0): the OpenRouter adapter, the agent and `investigate()`, the job entry `run.ts` with
  `--check`, the watch evals, and `watch/Dockerfile`.
- `watch` imports server modules through `server`'s package `exports` (`./*` to `dist/*.js` with
  declarations); Vitest in `watch` aliases them to `server/src` so tests need no build. The app
  `Dockerfile` installs and builds with `--filter '!watch'`, so the app image holds no ADK.
- Alternative: ADK as a server dependency and the job as another entry of the app image, as the
  cleanup job is. Rejected by the user on 2026-12-06: it puts 125 MB and a second OpenTelemetry
  SDK into the app image.
- The first task proves the layout: `pnpm build`, both Docker builds, and `watch` importing
  `server/tools.js` at runtime. If it does not work, stop and ask the user.

### Tables (one migration)

- `report_watch`: `report_id` (PK, FK `reports`, cascade), `user_id` (FK `user`, cascade),
  `enabled` (default false), `snapshot` jsonb (null until the first snapshot), `snapshot_version`,
  `checked_at`, `investigated_at`. The memory of when a report was checked and investigated.
- `watch_findings`: identity `id`, `report_id`, `user_id` (both cascade), `package`, `version`,
  `kind` (`vulnerability`, `deprecation`, `no_release`), `key` (the OSV id, or the kind), `facts`
  jsonb (the fetched facts shown, for a vulnerability also OSV's summary, with source and fetch
  date; for a vulnerability or deprecation, also the latest version, whether it still has it and,
  for a vulnerability, how many high, critical or severity-less vulnerabilities OSV lists for it
  that the recorded version does not have), `already_there`, `status` (`open`, `dismissed`,
  `closed`), `created_at`. Unique on (`report_id`, `package`, `version`, `kind`, `key`),
  so an insert of a finding already raised or dismissed does nothing: that is the "never twice"
  rule, in the database.
- `watch_proposals`: `report_id` (PK, so at most one per report; cascade), `user_id` (cascade),
  `base_version`, `report` jsonb, `schema_version`, `snapshot` jsonb (the facts of its packages;
  also read by `GET /api/reports/:id/watch` to say, per open finding, whether the proposal still has
  it), `created_at`.
- The `report_versions_source_check` constraint is replaced with one that adds `watch`. Old code
  never writes `watch`, so the running revision is unaffected.

Every row has `user_id` with cascade, as every user-owned table does, so deleting the account
deletes it; expired reports go with the cleanup job's delete.

### The snapshot

`watchFacts(pkg: PackageData)`: version, OSV `{ id, severity }[]`, npm `deprecated`, and
`latestReleaseDate`, a new npm field (the newest date in the packument's `time` among published
versions, computed next to `releasesLastYear`). It is a new prompt field too, which the comparison
may cite; no existing test changes except where the npm data is compared whole. The snapshot
also keeps npm's fetch date: "no release for 365 days" is raised only when the package went
stale after the snapshot, so a report that ranked an already stale package (whose date the
report shows) is not investigated for it (found in task 3.1).

Saved with every new version while `watch` is on for the owner, from the `PackageData` already
fetched for that version, so it costs no call: `generateReport()` returns `{ report, packages }`
(its callers in `app.ts` and `mcp.ts` change), and `saveReportVersion` already has the data. A
proposal stores the snapshot of its own data, which becomes the report's snapshot when approved.
Any new version also deletes a pending proposal and closes the open findings (the new snapshot is
the new baseline).

### The check

For each ranked package of the latest version: `fetchNpm(name, recordedVersion)` and
`fetchVulnerabilities(name, recordedVersion)`. Findings against the snapshot (spec, "What counts
as a finding"); a failed call skips the package. For each new vulnerability or deprecation
finding, one more lookup of the latest version (`resolveLatest`, then OSV and npm for it) fills
"latest version still has it". No AI call anywhere in the check.

### Run cache and concurrency

`sources.ts` gets `setRunCache(cache | undefined)`, set only by the job, as `setModelClient()` is
set only by the evals: while set, `getJson()` returns the stored promise for the same URL and body,
and at most 5 calls run at once. Checks, investigations and the comparison's data fetch all go
through it, so each package@version is fetched once per run. The app never sets it, so package
data is still not cached for any request.

### The investigation

`investigate({ report, findings, runTool })` in `watch/`: an `LlmAgent` with a fixed instruction
(rules only, no data), the report's ranked packages and the findings as the user message marked as
data (only facts code writes: OSV's summary and npm's deprecation message, text anyone can publish,
reach the agent only as tool results; decided by the user on 2026-12-06), and four tools: `searchPackages`, `getPackageData`, `checkVulnerabilities` (through
`runTool()` with the owner's context, results in the `promptFields()` shape with READMEs cut to
4,000 characters, as the chat sends them) and `choosePackages({ packages: string[1..5] })`, which
only records the choice. `RunConfig.maxLlmCalls` = 8, and the adapter stops the run past 60,000
tokens. No `choosePackages` call, a limit, or an error means no proposal.

Then code, not the agent: resolve every chosen name (an unknown name ends with no proposal), fetch
`PackageData`, run `compareCandidates()` with the report's saved need and framework, and store the
proposal. `saveReportVersion` is not given to the agent; nothing the agent outputs is report text.

- Alternative: `outputSchema` on the agent instead of a `choosePackages` tool. Rejected: a tool
  keeps the choice inside the same tool-calling loop the adapter already converts.

### The OpenRouter adapter

`OpenRouterLlm extends BaseLlm` (about 70 lines in the check): ADK `Content` to OpenAI messages and
tool calls, and back. It calls a new exported `postOpenRouter()` and `recordCall()` from
`openrouter.ts` (today's private `postChat()` and `recordAnswer()`, renamed and exported), so its
calls get the same `openrouter.ai` span, `ai_usage` row and log line as every AI call. Step names:
`watch_investigation` for the first call of an investigation, `watch_step` after, and the
comparison keeps `comparison`. The user and report on the rows come from `withUsageUser()` and
`setUsageReport()`, as MCP's `createReport` does.

### Limits

`limits.ts`: `WATCH_REPORT_GAP_DAYS = 3`, `WATCH_INVESTIGATIONS_PER_USER = 3`,
`WATCH_INVESTIGATIONS_PER_DAY = 100`, `WATCH_STEPS = 8`, `WATCH_TOKENS = 60_000`,
`WATCH_RUN_MINUTES = 30`, `WATCH_CONCURRENCY = 5`. The daily counts are today's
`watch_investigation` rows in `ai_usage` (per user, and for all), the same pattern as the report
and chat caps; the gap is `report_watch.investigated_at`. Reports are taken in `checked_at` order,
never checked first. A run checks the 30-minute deadline before each report.

### The job

`watch/src/run.ts`: start tracing, read flags (`FEATURE_ACCOUNTS`, `FEATURE_WATCH`, so the job
follows the same lists as the service), list enabled, unexpired reports whose owner has `watch` on,
check, raise findings, investigate within the limits, log one summary line (reports checked,
findings, failed checks, investigations, proposals, and the agent's tokens and cost; each comparison
call logs its own tokens and cost on its line, found in task 6.1). `--check`: read the secrets,
`select 1`, load the agent, check one fixed public package with npm and OSV; no AI call, no write.
`cloudTraceExport()` also exports when `CLOUD_RUN_JOB` is set. Each investigation is one root span
`watch.investigation` with `report.id`; the run's checks are one `watch.run` span.

### Endpoints and screens

Behind `watch` and `requireAccounts`, owner checks as the chat routes (401, then 404 for anything
but the caller's unexpired report, before any work):

- `PUT /api/reports/:id/watch` `{ enabled: boolean }`
- `GET /api/reports/:id/watch`: `{ enabled, findings: WatchFinding[], proposal: { report,
createdAt } | null }`
- `POST /api/reports/:id/watch/approve`: appends the proposal with source `watch` (its snapshot
  becomes the report's), deletes it, returns the `OwnedReport`; 404 without a pending proposal.
- `POST /api/reports/:id/watch/dismiss`: deletes the proposal, marks its open findings dismissed; 204.
- `GET /api/reports` gains `watched` and `proposal` per summary while `watch` is on for the caller.

Client: the switch and a "proposal" mark per row on `ReportsPage`; a watch panel on
`SavedReportPage` (latest version only) with the findings, each with its facts, source and fetch
date, "already there when the watch started" or "no severity given in OSV" where they apply, the
proposed report in `ReportView`, and Approve and Dismiss; `watch: 'watch'` in the version labels;
the privacy note paragraph. The shared page uses none of these endpoints.

### Release

- `cloudbuild.yaml`: build and push `$_WATCH_IMAGE` (same tag scheme, `depsie-watch:$COMMIT_SHA`)
  next to the app image; after Migrate, a `WatchCheck` step runs `$_WATCH_IMAGE` with `--check`
  and the secrets; Promote also runs `gcloud run jobs update depsie-watch --image=$_WATCH_IMAGE`.
- `scripts/promote.mjs` updates `depsie-watch` to the watch image of the promoted revision's
  commit; `docs/hosting.md` adds the same command to rollback.
- Created once by the user (documented in `docs/hosting.md`, as the cleanup job): the
  `depsie-watch` job (secrets `DATABASE_URL`, `OPENROUTER_API_KEY`, `GITHUB_TOKEN`; the flag
  variables; task timeout 35 minutes; no retries), the daily scheduler at 04:00 UTC (after the
  cleanup at 03:00), and an alert policy on failed executions of the job with an email channel.

### Evals

Cases in `evals/watch.json`, recorded data in `evals/watch/<case>.json` (the report, its
snapshot, the checked facts and the tool and package data keyed by name and input), written by
`pnpm eval:record-watch` and edited by hand for the injected text. `pnpm eval --watch` (in `watch/`,
since it needs ADK) runs the check and `investigate()` 3 times per case with fixture tools and a
fixture `getJson`, scores by code, and writes its section of `results.md`; the Eval workflow gets
a `watch_only` input.

## Risks / Trade-offs

- [ADK changes its API or telemetry defaults] → pinned to 2.5.0; a test fails if a watch span
  holds `gen_ai.tool.call.arguments`, `gen_ai.tool.call.result`, `gen_ai.input.messages` or
  `gen_ai.output.messages`.
- [Two OpenTelemetry SDK copies in the job image] → ADK's tracer reaches our provider through the
  global API (seen in the check); only the job image carries the copy.
- [The job and the service read the flags separately] → both read the same variables, and a flag
  change goes through "Smoke live" for the service and a documented `gcloud run jobs update` for
  the job.
- [A finding without a severity raises false alarms] → accepted on 2026-12-06; limited by the
  3-day gap and the caps, and shown as "no severity given in OSV".
- [Replacement search quality is poor (seen in the check)] → measured by the watch evals' expected
  kept and dropped packages; the instruction is tuned there, not in code.
- [The first run checks every enabled report at once] → only reports switched on are checked,
  calls are shared and limited to 5 at a time, and the 30-minute limit carries the rest over.

## Migration Plan

1. Merge with `watch` off. The migration adds the three tables and the constraint; the app image
   drops nothing.
2. Before the first deploy that has the Promote line for `depsie-watch`, the user creates the job,
   the scheduler (paused) and the alert, as documented.
3. Deploy: the `WatchCheck` step runs; the job moves to the new image on promotion.
4. Turn on for the user's login: `FEATURE_WATCH=<login>` on the service through "Smoke live" and
   on the job; unpause the scheduler.
5. Rollback: traffic back with the documented command, then the job to the previous commit's watch
   image. Turning `watch` off hides everything; the tables can stay.

## Open Questions

- The exact scheduler time, if 04:00 UTC collides with anything when the job is created.
