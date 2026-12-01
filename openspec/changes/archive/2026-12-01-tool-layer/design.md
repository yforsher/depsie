# Design

## Context

See proposal.md for why. The functions the tools need already exist in `server/src`:

- `candidates.ts`: `search()` (npm search with the 1,000 weekly download floor) and
  `resolveLatest()` (unknown name gives `undefined`, other failures throw `NpmError`), both private
  today and used inside `findCandidates()`.
- `packageData.ts`: `fetchPackageData({ name, version })`, which never fails on a source failure
  and returns groups with `source`, `url`, `page`, `fetchedAt` and `data` or `unavailable`.
- `sources.ts`: `fetchVulnerabilities(name, version)`, used by `fetchPackageData()` through its
  private `settle()`.
- `report.ts`: `compareCandidates(request, packages, signal)`, the comparison call with every
  existing check (references, coverage, code-written facts); `REPORT_TIMEOUT_MS` is private.
- `reports.ts`: `findOwnedReport(id, userId, version?)`, `findOwnedInputs(id, userId)` and
  `appendVersion(id, userId, report)`, which always writes source `refresh`.

No route, agent or model calls the tools in this part. The specs are in `specs/agent-tools/spec.md`.

## Goals / Non-Goals

**Goals:**

- One module, `server/src/tools.ts`, that Parts 3 to 7 import unchanged.
- Each tool a thin wrapper over the function the pipeline already uses.

**Non-Goals:**

- JSON Schema conversion for a model or MCP (Parts 3 and 4 do it from the Zod schema, with Zod 4's
  `z.toJSONSchema()`).
- Limits, caps, flags, spans per tool call, or an agent loop: each caller adds its own.
- `createReport` (decided 2026-12-01, proposal.md).

## Decisions

**Tool shape.** A tool is a plain object `{ name, description, input, run(input, context) }`,
where `input` is a Zod object schema and `run` is typed by `z.infer` of it and returns a typed
result. `tools` is an object keyed by name, and `runTool(name, rawInput, context)` looks the tool
up, parses the input with `safeParse` and calls `run`. Callers get one entry point that always
validates first. Alternative: a class per tool, or an agent SDK's tool type; rejected as more
code with no second user, and the chat is built without a framework.

**Errors.** `ToolError` with a `kind` of `input` (schema failure or unknown tool, message lists the
Zod issues) or `not_found` (unknown package, or a report the context's user cannot see). Other
failures (`NpmError`, `AiError`, database errors) are thrown unchanged, so each caller maps them as
the report endpoint already does. A missing and a not-owned report give the same `not_found`
message, as the routes give the same 404.

**Context.** `ToolContext = { userId: string; reportId: string | null; versionSource: 'chat' |
'agent' }`. Every tool caller is a signed-in user (chat, MCP, watch), so `userId` is required.
Input schemas are `.strict()`, so an input carrying `userId` or any field not in the schema is an
input error rather than silently ignored. `getReport` takes the report id in its input (MCP's
"show my last report" needs to name one), checked against `context.userId`. `saveReportVersion`
takes no report id: it writes only to `context.reportId`, so a model can never pick the report it
writes to; a null `reportId` is `not_found`.

**searchPackages.** Input `{ keywords }` (1 to 200 characters), result `{ packages: string[] }`.
It calls `search()`, exported from `candidates.ts` as `searchPackages()`, which `findCandidates()`
keeps calling. The framework peer check stays inside `findCandidates()`: it needs a `/latest`
lookup per result and runs only when slots are free, which is pipeline logic, not search.

**getPackageData.** Input `{ name, version? }`. The name must match npm's name rules, since it goes
into registry URLs: a path, query or fragment in it would fetch another package or version.
The version, `latest` when none is given, is checked with the registry through `resolveVersion()`
(exported, `encodeURIComponent` on the version); `undefined` (an unknown name, a version npm does
not have, or a range, which the registry answers with 404) is `not_found`. Changed after the code
review: running a given version directly made `checkVulnerabilities` answer "no known
vulnerabilities" for a version that does not exist. Result: `PackageData`.

**checkVulnerabilities.** Input `{ name, version? }`, resolved as above. Result: the OSV group
exactly as `fetchPackageData()` builds it (`settle('OSV', ...)` moved to an exported
`fetchVulnerabilityGroup(name, version)` in `packageData.ts`, which `fetchPackageData()` calls), so
a tool result and a report hold the same shape with `source`, `page` and `fetchedAt`.

**getReport.** Input `{ reportId: uuid, version?: positive integer }`. Result: `OwnedReport` from
`findOwnedReport(reportId, context.userId, version)`; `undefined` is `not_found`.

**saveReportVersion.** Input `{ packages }`: 1 to `MAX_CANDIDATES` (5) names, distinct (a Zod
refine). Order: `findOwnedInputs(context.reportId, context.userId)` first (not found before any
outside call), then `resolveLatest()` for every name (all unknown names in one `not_found`
error, before any AI call), then `fetchPackageData()` for each, then `compareCandidates()` with the
saved need and framework and an `AbortSignal.timeout(REPORT_TIMEOUT_MS)` (exported), then
`appendVersion(reportId, userId, report, context.versionSource)`. Result: the new version as
`OwnedReport`. `appendVersion()` gains the `source` parameter; the refresh route passes
`'refresh'`. Fetching fresh data for every package means all evidence of a version shares one
fetch time, which Part 5 requires.

**Usage and limits.** `compareCandidates()` goes through `chatJson()`, which records an
`ai_usage` row with source `comparison` for whatever user the caller's `usageUser` context holds.
The daily report cap counts only `query_expansion` rows, so a saved version does not count as a
report, matching the plan (a chat edit counts only as a turn). The turn caps are Part 4's.

**Tests.** `tools.test.ts` with the existing `mockSources()` / `fakeFetch()` fixtures and PGlite:
each tool rejects invalid input and returns the expected shape; `getReport` and
`saveReportVersion` refuse another user's report; `saveReportVersion` appends a version with the
context's source and rejects 6 names. The existing report, refresh and endpoint tests stay
unchanged.

## Risks / Trade-offs

- [A tool with no caller can drift from what Parts 3 and 4 need] → Its inputs follow the plan's
  wording for those parts; a later part changes the module in its own change if needed.
- [Exporting `search()` and `resolveLatest()` widens `candidates.ts`] → Only these two, and the
  pipeline keeps using them, so there is still one implementation.
- [`saveReportVersion` may take up to 90 seconds] → Same deadline as a report; the chat loop in
  Part 5 accounts for it.

## Migration Plan

No schema change and no flag: nothing calls the tools yet. Deploys as usual; rollback is a revert.
