# Design

## Context

`WatchPanel` shows, per package version with open findings, a group led by a code-written line
("Update to axios 1.22.0: it fixes all 11 ..."), the advisory cards, a proposal line, and below
them the pending proposal ("Ranking changes", "Show the proposed version", Approve and Dismiss).
The proposal's summary, the agent's grounded reason, is only inside "Show the proposed version".

`tools.saveReportVersion` already does what "Update the current packages" needs: it checks the
owner, resolves each name to its latest version, fetches it, runs `compareCandidates()` (grounding
checked there), appends a version and records the snapshot. No route calls it yet. The daily cap
counts `query_expansion` rows in `ai_usage`, which this path never makes.

## Goals / Non-Goals

**Goals:**

- The card shows the proposal first and apart, with its reason, then the update facts per package.
- The owner can take only the update, grounded the same way as every report.
- An update counts as one report.

**Non-Goals:**

- No change to the check, the investigation, the agent or the evals: the proposal is the same.
- No new data stored, no migration.
- The chat's own use of `saveReportVersion` (agents plan, Part 6) is not part of this change.

## Decisions

**Layout.** The card becomes, top to bottom:

1. The proposal block, when one is pending: headline ("A different package now ranks first:
   undici 7.16.0" or "<name> still ranks first in a fresh comparison"), the proposal's `summary`
   claim with its evidence links (the same claim component the report uses), the "Ranking changes"
   list, "Approve the new ranking", "Dismiss", and "Show the full comparison" (the existing
   collapsible proposed report).
2. One block per package version with findings: the update line as a heading ("If you keep axios:
   update to 1.22.0"), a short checklist (fixes N of M, adds none or adds K, major version change),
   the deprecation sentence, "Update the current packages", and the advisory cards in a collapsed
   `<details>` labelled "11 advisories fixed" (or "3 advisories", when some or none are fixed). The
   proposal line under the group goes away: block 1 and the ranking changes say it.

Merged form: when the proposal's rank 1 name equals the latest version's rank 1 name and every
package with open findings is ranked in the proposal at the version its finding names as latest,
block 1 is not shown; each package line reads "Update <package> to <latest>", the ranking changes
sit under it, and its buttons are "Approve the update" and "Dismiss" (the same endpoints). The
check is code in `WatchPanel` over data it already has (the ranking it gets from
`SavedReportPage`, the proposal's ranking and each finding's `latest`).

"Update the current packages" is shown once per card, in the first package block, since it updates
every ranked package, not one.

**Route.** `POST /api/reports/:id/watch/update` in `server/src/watch/routes.ts`, with the same guards
as refresh: signed in, `accounts` and `watch` on for the user, owner (404 otherwise, before any
outside call), the hourly report limiter and the daily cap. It reads the latest version's ranked
names and calls `tools.saveReportVersion.run({ packages }, context)` with source `watch` and the
watch flag, then answers with the saved report like refresh. Alternative considered: a new pipeline
function; rejected, since `saveReportVersion` already resolves, fetches, compares, appends and
snapshots, and its tests cover an unknown package and a foreign report.

**Counting.** The update's comparison call is recorded with source `package_update` instead of
`comparison`: the usage context (`withUsageUser`) gets an optional source override for the
comparison call, set only by this route. `reportsToday` and the usage page's report count count
`query_expansion` and `package_update`. Alternative considered: recording a fake `query_expansion`
row; rejected, since `ai_usage` holds only real calls.

**Version source.** `watch`, like an approved proposal: both come from the watch card. No schema
change, since `watch` is already allowed.

## Risks / Trade-offs

- [A refresh or a new proposal lands between loading the card and clicking update] -> The update
  reads the ranked names at request time from the latest version, so it updates what the report
  ranks now.
- [The comparison may rank the current packages in a different order] -> Accepted: the order is
  the grounded comparison's, as on refresh; the card says the update compares the same packages,
  not that it keeps their order.
- [The merged form hides block 1 when the proposal also changed rank 2 or below] -> The ranking
  changes list is still shown in the merged block, so a dropped or added lower package is visible.
