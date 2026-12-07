# Proposal

## Why

In the first live watch run (2026-12-07), the watch card on an axios 0.21.1 report led with a green
"Update to axios 1.22.0", while the proposal behind "Show the proposed version" ranked undici first.
The two answers compete, the proposal's reason is hidden, and the owner has no way to take only the
update. The owner should see two clear, separate recommendations: a different package now ranks
first, and the current package should be updated.

## What Changes

- The watch card leads with the proposal's recommendation when a proposal is pending: "A different
  package now ranks first: <name> <version>", the proposal's own grounded summary as the reason,
  the ranking changes, and "Approve the new ranking" and "Dismiss". When the proposal keeps the
  same package first, it reads "<name> still ranks first in a fresh comparison".
- Under it, one block per package with findings, written by code from OSV and npm facts: "If you
  keep <package>: update to <latest>", with a checklist (fixes N of the findings, adds no high or
  critical vulnerability or adds M, major version change), and the advisory cards folded under
  "N advisories fixed". "Update" wording never appears when the latest version fixes none of them.
- A new "Update the current packages" button in that block: a new version of the report comparing
  the packages it already ranks, each at its latest version, with no new candidates. It uses the
  existing grounded comparison and no agent, and counts as one report against the daily cap, like
  a refresh. Like any new version, it drops a pending proposal.
- When the proposal keeps the same package first and ranks every package with findings at its
  latest version, the two blocks become one: "Update <package> to <latest>", with "Approve the
  update" and "Dismiss", and no separate update button.
- The group line no longer says what the proposal ranks: the proposal block says it.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `report-watch`: how the card shows the proposal and the update (replaces the group line's
  wording and proposal line), and the new "update the current packages" action.
- `usage-limits`: a version made by "Update the current packages" counts as one report in the
  daily cap.

## Impact

- `client/src/components/WatchPanel.tsx` and its tests, `client/src/api.ts`, `client/src/index.css`.
- New route `POST /api/reports/:id/watch/update` in `server/src/watch/routes.ts`, behind the
  `watch` flag, owner only, with the hourly limiter and the daily cap; it reuses
  `tools.saveReportVersion` with the report's ranked package names.
- `server/src/limits.ts`, `server/src/usage.ts`: the update's comparison call is recorded under its
  own usage source and counted as a report.
- `client/AGENTS.md`, `server/AGENTS.md`.
- No migration; the watch stays on for the owner's login only.
