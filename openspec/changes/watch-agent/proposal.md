# Proposal

## Why

A saved report is right on the day it was made, but a package it recommends can later get a
serious vulnerability, be deprecated or stop being released, and nothing tells the owner. Part 5
of `docs/plan-agents.md` adds a watch agent that checks watched reports every day on its own,
shows what changed and proposes an updated version, which changes the report only when the owner
approves it. It is also the plan's first agent built with a framework (ADK for TypeScript, checked
on 2026-12-06) and the first that runs with no user message.

## What Changes

- A watch switch per saved report on the reports page, for its signed-in owner, behind a new
  `watch` flag (also a list of logins).
- A snapshot per report of the watched facts of each ranked package at the version the report
  recorded: its version, OSV vulnerability ids and severities, npm deprecation and the package's
  latest release date. It is saved with every new version of a signed-in report while `watch` is
  on for its owner, or at the first check of an older report.
- A daily Cloud Run job, started by Cloud Scheduler, checks every watched report against its
  snapshot with npm and OSV only, and no AI call. A finding is a new high or critical
  vulnerability (an OSV entry without a severity counts as high, shown as "no severity given in
  OSV"), a deprecation, or no release of the package for 365 days. Each finding says whether the
  package's latest version still has it. Findings of a report's first check are shown as already
  there when the watch started, and start nothing.
- When a check finds something new, the agent (ADK, on the OpenRouter model through a small
  adapter) investigates with the read tools, may search for replacements, and chooses the
  packages; the existing comparison call writes the proposed report, which passes the grounding
  check. A report has at most one pending proposal, built from its latest version and covering
  all its open findings.
- The owner sees a mark on the report in the list and, on the report page, the findings and the
  proposed version with Approve and Dismiss. Approve appends it as a version with the new source
  `watch`; Dismiss closes the proposal and its findings, which are not raised again. Adding a new
  version drops a pending proposal. A proposal is never shown through a share link.
- Memory per report in the database: each finding raised and whether it was dismissed, when the
  report was last checked and last investigated, so the same finding is never raised twice.
- Limits in code: one run a day that stops after 30 minutes; at most one investigation per report
  every 3 days, 3 per user a day and 100 a day across all users (reports checked longest ago go
  first); a step and token limit per investigation; each package@version fetched once per run,
  about 5 outside calls at a time, kept in memory for that run only; a failed check is skipped and
  never counts as a change. Watch AI calls are recorded in `ai_usage` under their own step names
  and do not use up reports.
- The job runs from its own image (ADK stays out of the app image), built by the same release as
  the app, checked with a `--check` run before promotion, moved to the new image only when the app
  revision is promoted, and watched by an alert on failed runs.
- Watch evals: fixtures with a new vulnerability, a deprecation, no change and the injection cases;
  an injection case also fails if the text changes whether the agent chooses the package that
  carries it.
- The privacy note, `docs/product.md` and `AGENTS.md` describe the snapshot, memory and proposals,
  deleted with the report and the account; the vulnerability watch is no longer out of scope.

## Capabilities

### New Capabilities

- `report-watch`: watching a saved report: the switch, the snapshot, the daily check and its
  findings, the investigation and proposal, approval and dismissal, memory, limits, and what logs
  and traces hold.

### Modified Capabilities

- `feature-flags`: adds the `watch` flag, which also accepts a list of logins.
- `saved-reports`: versions can have the source `watch`; the privacy note describes the watch data.
- `deployment`: the watch job's image is built and checked with each release and follows
  promotion and rollback, as the cleanup job does.
- `evals`: adds the watch cases and how they are scored, including the choice check for injection.

## Impact

- New workspace package `watch/` (job entry, ADK agent, OpenRouter adapter) with `@google/adk`
  as its only new dependency, and its own Dockerfile; the app image does not install it.
- Server: new tables and one migration (switch, snapshot, findings, proposal, memory, and `watch`
  in `report_versions_source_check`); the check, finding and proposal logic and the owner's
  endpoints; `latestReleaseDate` in the npm data; the snapshot saved with each new version;
  `ai_usage` writing from outside `openrouter.ts`; the `watch` flag.
- Client: the switch and mark on `ReportsPage`, the findings and proposal panel on
  `SavedReportPage`, the `watch` label in the version list, the privacy note.
- Release: `cloudbuild.yaml` (build, push and `--check` the job image, update the job on
  promotion), `scripts/promote.mjs`, `docs/hosting.md` (job, scheduler, alert, rollback).
- Evals: watch cases in `evals/`, a watch runner and scorer in `server/src/evals/` or `watch/`.
- Docs: `AGENTS.md`, `docs/product.md`, `server/AGENTS.md`, `client/AGENTS.md`,
  `docs/plan-agents.md` (cost per investigation).
- No change to the form flow, MCP or the chat.
