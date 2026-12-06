# Watch

The watch agent's Cloud Run job (agents plan, Part 5), with ADK for TypeScript (`@google/adk`,
pinned to 2.5.0). Built into its own image (`Dockerfile`), so the app image holds no agent
framework. The check, the store and the endpoints are in `server/src/watch/`; this package holds
only what needs ADK.

It imports the server's compiled modules (`server/<module>.js`, through `server`'s package
`exports`); `vitest.config.ts` points those imports at `server/src`, so tests need no build.
`pnpm build` (CI runs it) type-checks it against the server's declarations.

## Code structure

- `src/llm.ts`: `OpenRouterLlm`, ADK's model interface over OpenRouter. ADK contents become
  OpenAI chat messages and tool calls, and back; each call goes through the server's
  `postOpenRouter()` and `recordCall()`, so it gets the same `openrouter.ai` span, `ai_usage` row
  (user and report from `withUsageUser()` and `setUsageReport()`) and log line as every AI call.
  One instance per investigation: its first call is recorded as `watch_investigation` (the daily
  caps count those), later ones as `watch_step`, and a call is refused once the investigation has
  used `WATCH_TOKENS` (60,000).
- `src/investigate.ts`: `investigate(target, { model, runTool })`, one investigation. An
  `LlmAgent` with a fixed instruction (rules only), the report's need, framework, ranked packages
  and findings as data in the user message (only facts code writes: OSV's summary and npm's
  deprecation message, text anyone can publish, reach it only as tool results), and four tools: `searchPackages`, `getPackageData` and
  `checkVulnerabilities` (`runTool` is the server's `runTool()` with the owner's context in the job,
  recorded data in the evals; package data in the chat's `promptFields()` shape, READMEs cut) and
  `choosePackages`, which only records 1 to 5 names. `saveReportVersion` is never offered and the
  agent writes no report text. `maxLlmCalls` is `WATCH_STEPS` (8). Then code resolves every chosen
  name, fetches it, runs `compareCandidates()` with the report's saved inputs (grounding checked
  there) and stores the proposal with the facts of its packages. Outcomes: `proposed`,
  `no_choice`, `limit` (call limit) and `unknown_package` (a chosen name npm does not have); other
  failures throw.
- `src/job.ts`: `runWatch(options)`, one daily run: every unexpired report with the watch
  switched on whose owner `accounts` and `watch` are on for (`listWatched()`, checked longest ago
  or never first), until the deadline, read before each report; the rest wait for the next run,
  which takes them first. Each report is checked (`checkReport()`), and its open findings that are
  new (not `already_there`) and raised since its last investigation are investigated when
  `watchInvestigationAllowed()` allows (3-day gap, 3 per user and 100 for all a day): its
  `investigated_at` is set, and `investigate()` runs under the owner's usage context with the
  report id, in its own trace (root span `watch.investigation` with `report.id` and
  `watch.outcome`). A finding held back by a limit is investigated on a later run. One report's
  failure logs its id and the error's name, and the run goes on. The checks are one `watch.run`
  span. It logs one summary line: reports checked, findings, failed checks, investigations,
  proposals, and the agent's tokens and cost (each comparison call logs its own). Never the need,
  a tool input or a user id. `runCheck()`, the deploy's check: the secrets are set, `select 1`,
  ADK loads, and npm and OSV answer for axios 0.21.1; no AI call, no write.
- `src/run.ts`: the job's entry point: tracing (exported from a Cloud Run job, `CLOUD_RUN_JOB`),
  the database, the run cache (`setRunCache()`), the flags from the same variables as the service,
  `WATCH_RUN_MINUTES` (30) and the owner's tool context; `--check` runs `runCheck()`. A failure
  exits non-zero. Pending spans are sent before it ends.

- `src/evals/`: the watch evals (`pnpm eval --watch`, `docs/evals.md`): the cases, a fixture
  `fetch` that answers every outside call from the recording, the runs through `checkReport()` and
  `investigate()`, the scorer and the results table. Left out of the build, as the server's evals
  are; `tsconfig.evals.json` makes tsx read the server's sources.

## Run locally

`pnpm watch` builds the job and runs it once with the root `.env` (the dev database); `pnpm watch
--check` runs the deploy's check. A run checks only reports whose watch is switched on, and makes
real AI calls when they have new findings.

## Traces

ADK's spans (`invoke_agent`, `generate_content`, `execute_tool`) reach the server's tracer
provider. They hold no tool input, tool result or message text by default; ADK adds them only when
`OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT` is `SPAN_ONLY` or `SPAN_AND_EVENT`, which the
job never sets. A test fails if a watch span holds `gen_ai.tool.call.arguments`,
`gen_ai.tool.call.result`, `gen_ai.input.messages` or `gen_ai.output.messages` (checked to fail
with `SPAN_ONLY` on 2026-12-06).
