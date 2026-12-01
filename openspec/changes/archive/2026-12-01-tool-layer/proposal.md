# Proposal

## Why

The MCP server (Part 3), the chat (Parts 4 to 6) and the watch agent (Part 7) all need to call
the same server functions as tools, with the same input checks and the same ownership rules.
Building that layer once, before any agent exists, keeps one implementation and puts the
permission rules in code from the start (`docs/plan-agents.md`, Part 2).

## What Changes

- A new server module that exposes five tools, each with a name, a description, a Zod input
  schema and a typed result: `searchPackages`, `getPackageData`, `checkVulnerabilities`,
  `getReport` and `saveReportVersion`.
- Every tool runs with a context set by the server (the signed-in user's id, the report id, the
  source a saved version records). The model's input never chooses whose data a tool reads or
  writes; a report the context's user does not own reads as not found.
- `saveReportVersion` takes 1 to 5 package names, never report text: the server resolves and
  fetches their data, runs the existing comparison call with the report's saved need and
  framework, checks the result as today and appends it as a new version.
- The pipeline calls the same functions as the tools (the npm search, package data and
  vulnerability fetch), so there is one implementation. Report behavior does not change.
- Decided on 2026-12-01: `createReport` is not part of this module. Part 3 adds it in the MCP
  layer, where its limits and saving live, by wrapping the existing pipeline.
- No route, flag or model calls these tools yet; nothing changes for users.

## Capabilities

### New Capabilities

- `agent-tools`: the tools agents and MCP call, their input validation, their results and the
  server-set context that decides whose data they read and write.

### Modified Capabilities

None. The pipeline, the refresh and every endpoint keep their current behavior.

## Impact

- New `server/src/tools.ts` (and its test).
- `server/src/candidates.ts`: the npm search becomes the exported function `searchPackages`
  uses.
- `server/src/reports.ts`: `appendVersion()` takes the version's source (refresh passes
  `refresh`, as today).
- `server/AGENTS.md`: the code structure lists the tool module.
- No new dependency, no schema change, no migration.
