# report-watch Specification

## Purpose

Watches the signed-in owner's saved reports on a schedule, shows when a ranked package gets a
serious vulnerability, is deprecated or stops being released, and proposes an updated version that
changes the report only when the owner approves it.

## Requirements

### Requirement: The owner turns the watch on per report

The reports page SHALL show a watch switch on each of the signed-in user's saved reports while
`watch` and `accounts` are on for them. The switch SHALL be off for every report until the owner
turns it on. Only the owner SHALL change it: without a session the request SHALL get 401, and
another user's, an anonymous, an expired, a missing or a non-uuid report SHALL get 404.

#### Scenario: Owner turns it on

- **WHEN** the owner turns the switch on for one report
- **THEN** that report is watched from the next run and their other reports are not

#### Scenario: Another user's report

- **WHEN** a signed-in user turns the watch on for another user's report
- **THEN** the response is 404 and nothing changes

#### Scenario: Flag off

- **WHEN** `watch` is off for the signed-in user
- **THEN** the reports page shows no switch and the watch endpoints answer 404

### Requirement: A snapshot records the watched facts of a version

The watch SHALL keep one snapshot per report: for each ranked package, the version the report
recorded, its OSV vulnerability ids and severities, its npm deprecation and the package's latest
release date. It SHALL be saved with every new version of a signed-in report while `watch` is on for
the owner, and at the first check of a report that has none.

#### Scenario: New version

- **WHEN** a signed-in owner with `watch` on refreshes a report
- **THEN** the report's snapshot is replaced by the facts fetched for the new version

#### Scenario: Older report

- **WHEN** the run checks a watched report that has no snapshot
- **THEN** it saves one from the facts fetched in that run

### Requirement: The daily check makes no AI call

Once a day the run SHALL check every watched report: it fetches npm and OSV data for each ranked
package at the version the report recorded, and compares it with the snapshot. Checking SHALL make
no AI call.

#### Scenario: Nothing changed

- **WHEN** a watched report's packages have the same facts as its snapshot
- **THEN** no finding is raised and no AI call is made

#### Scenario: Recorded version checked

- **WHEN** a report recorded axios 0.21.1 and a newer axios exists
- **THEN** the check fetches the vulnerabilities of 0.21.1, not of the newest version

### Requirement: What counts as a finding

A finding SHALL be one of: a vulnerability id not in the snapshot whose severity is high or
critical, or missing; a deprecation of the recorded version not in the snapshot; or no release of
the package for 365 days. Lower severities SHALL not be findings.

#### Scenario: New high vulnerability

- **WHEN** OSV lists a high vulnerability for the recorded version that the snapshot does not hold
- **THEN** a finding is raised for it

#### Scenario: Moderate vulnerability

- **WHEN** OSV lists a new moderate vulnerability for the recorded version
- **THEN** no finding is raised

#### Scenario: No severity

- **WHEN** OSV lists a new vulnerability with no severity
- **THEN** a finding is raised, and it shows "no severity given in OSV" next to its id, never "high"

#### Scenario: No release for a year

- **WHEN** the package's latest release is more than 365 days old
- **THEN** a finding is raised that states the latest release date

### Requirement: A finding says whether the latest version still has it

A vulnerability or deprecation finding SHALL state, from fetched data, whether the package's latest
version still has it, and name that version. It SHALL state only fetched facts, each with its
source and fetch date. A vulnerability finding SHALL also show OSV's summary of the advisory as
fetched, without quotes, and link to its OSV advisory page, so findings with different ids can be
told apart; a deprecation finding SHALL show npm's message in quotes, since the package's author
writes it. A severity SHALL be shown as OSV gives it, in sentence case ("High", "Critical")
(decided by the user on 2026-12-06).

#### Scenario: Fixed in a newer version

- **WHEN** OSV lists a vulnerability for the recorded version but not for the latest version
- **THEN** the finding says OSV lists it for the recorded version and not for the latest, naming both versions

#### Scenario: Advisory summary

- **WHEN** a vulnerability finding is raised and OSV gives a summary for it
- **THEN** the finding shows that summary and a link to the advisory on OSV; with no summary, it
  says OSV gives none

### Requirement: A package's findings say what its latest version fixes

The open findings of one package version SHALL be shown together, led by one line written by code
from fetched facts, never by the model. The line SHALL count the findings that OSV no longer lists
for the package's latest version as fixed in it, and the high, critical or severity-less
vulnerabilities that OSV lists for the latest version but not for the recorded one, counted when
the check runs, as added. When the latest version fixes at least one finding, the line SHALL read
"If you keep <package>: update to <latest>", or "Update <package> to <latest>" when the card shows
one merged recommendation, and give both counts as a checklist; when it fixes none, it SHALL say
the latest version still has them all, with no "update". The line SHALL be marked clean only when
the latest version fixes every finding and adds none. It SHALL say when the update changes the
major version. A deprecation SHALL be stated in its own words, not counted with the
vulnerabilities. The group's advisory cards SHALL be folded under a count of what the update
fixes. A card SHALL show its own latest-version or proposal tag only when the group's line does
not speak for all its findings. A finding raised before the added count was kept SHALL leave the
added count out, never state it as zero (decided by the user on 2026-12-06 and 2026-12-07).

#### Scenario: Clean update

- **WHEN** OSV lists none of axios 0.21.1's 11 findings for axios 1.22.0 and no new high or
  critical vulnerability for it
- **THEN** the line reads "If you keep axios: update to 1.22.0", says it fixes all 11 and adds no
  high or critical one and that it is a major version change from 0.21.1, is marked clean, and the
  11 cards are folded under "11 advisories fixed"

#### Scenario: Update that adds vulnerabilities

- **WHEN** the latest version fixes all of a package's findings but OSV lists 2 new high
  vulnerabilities for it
- **THEN** the line offers the update, says it fixes them and has 2 new high or critical
  vulnerabilities, and is not marked clean

#### Scenario: Latest version fixes some

- **WHEN** the latest version fixes 10 of 11 findings
- **THEN** the line says it fixes 10 of these 11, is not marked clean, and each card says whether
  it is fixed in the latest version

#### Scenario: Latest version fixes none

- **WHEN** OSV lists all 3 of a package's findings for its latest version
- **THEN** the line says the latest version still has all 3, with no "update"

#### Scenario: Proposal replaces the package

- **WHEN** a pending proposal no longer ranks the package
- **THEN** the package's line says nothing about the proposal, and the proposal block's ranking
  changes say the package is no longer ranked

### Requirement: The first check shows what was already there

At the first check of a report saved before it had a snapshot, findings SHALL be shown labelled as
already there when the watch started, not as new. They SHALL start no investigation and no
proposal.

#### Scenario: Older report with a known vulnerability

- **WHEN** the first check of an older report finds a high vulnerability
- **THEN** the report page shows it as already there when the watch started, and no AI call is made

### Requirement: A failed check is not a change

When a package's npm or OSV call fails, the run SHALL skip that package for the day: it SHALL
raise no finding for it, close none and keep its snapshot. The run SHALL log how many checks
failed.

#### Scenario: OSV times out

- **WHEN** the OSV call for a package with a known vulnerability fails
- **THEN** its vulnerability is not treated as fixed, and the snapshot is unchanged

### Requirement: A finding is never raised twice

The watch SHALL remember, per report, each finding raised and whether it was dismissed. A finding
already raised SHALL not be raised again, and a dismissed one SHALL not come back.

#### Scenario: Dismissed finding

- **WHEN** the owner dismissed a finding and the next run sees the same vulnerability
- **THEN** no finding is raised and no AI call is made

### Requirement: A new finding starts an investigation

When a run raises a new finding on a watched report, the agent SHALL investigate it with the read
tools, may search for replacements, and SHALL choose 1 to 5 packages. The existing comparison call
SHALL write the proposed report for the report's need and framework from freshly fetched data, and
it SHALL pass the same grounding check as every report. The agent SHALL write no report text.

#### Scenario: Investigation

- **WHEN** a watched report gets a new high vulnerability in its rank 1 package
- **THEN** a proposal is stored whose report was written by the comparison call and whose evidence points only to fields fetched for it

#### Scenario: Unknown package chosen

- **WHEN** the agent chooses a package name npm does not have
- **THEN** no comparison call is made and no proposal is stored

### Requirement: A report has at most one pending proposal

A proposal SHALL be built from the report's latest version and cover all its open findings. A new
investigation SHALL replace a pending proposal. A proposal SHALL have no expiry of its own; adding
a new version to the report SHALL drop it.

#### Scenario: Second finding

- **WHEN** a report has a pending proposal and a later run raises a new finding and investigates
- **THEN** the new proposal replaces the old one

#### Scenario: Owner refreshes

- **WHEN** the owner refreshes a report that has a pending proposal
- **THEN** the proposal is gone and the report shows no Approve button

### Requirement: A finding says whether the proposal still has it

While a proposal is pending, each open finding SHALL state, from the facts stored with the
proposal, whether the proposed report still has it: the package is not ranked in the proposal, or
the proposal ranks a version that still has it, or one that does not, naming that version. This
SHALL be decided in code from fetched facts, never by the model (decided by the user on
2026-12-06).

#### Scenario: Package replaced

- **WHEN** a proposal no longer ranks the package with a finding
- **THEN** the finding says the proposal does not rank that package

#### Scenario: Version still affected

- **WHEN** a proposal ranks a version that OSV still lists the vulnerability for
- **THEN** the finding says the proposal's version still has it, naming the version

#### Scenario: No proposal

- **WHEN** a report has open findings and no pending proposal
- **THEN** the findings say nothing about a proposal

### Requirement: A proposal shows how the ranking changes

While a proposal is pending, the report page SHALL list, above the proposed version, how its
ranking differs from the latest version's, worked out in code from the two rankings, never by the
model. Each package whose place or version changes is listed once: one that moves (from its old
rank to its new one), one that is new (with its rank), one that is no longer ranked (with its old
rank), or one that keeps its rank on another version (with both versions). Packages that keep both
their rank and their version are not listed (decided by the user on 2026-12-06).

#### Scenario: Packages move

- **WHEN** the latest version ranks ws 1st and socket.io 2nd, and the proposal ranks socket.io 1st
  and ws 2nd
- **THEN** the list says socket.io moves from 2 to 1 and ws moves from 1 to 2

#### Scenario: Package replaced

- **WHEN** the proposal drops axios, ranked 1st, and ranks undici 1st
- **THEN** the list says undici is new at 1 and axios is no longer ranked, having been 1st

#### Scenario: Same rank, new version

- **WHEN** the proposal keeps ws 1st but ranks 8.23.1 instead of 8.17.0
- **THEN** the list says ws stays 1st, from 8.17.0 to 8.23.1

#### Scenario: Nothing else changes

- **WHEN** a package keeps its rank and version in the proposal
- **THEN** the list does not name it

### Requirement: The owner approves or dismisses a proposal

The report page SHALL show the open findings and the pending proposal with Approve and Dismiss,
and the reports page SHALL mark each report that has a pending proposal. Approve SHALL append the
proposed report as a new version with source `watch`. Dismiss SHALL close the proposal and mark
its findings dismissed. Until approved, a proposal SHALL change no report.

#### Scenario: Approve

- **WHEN** the owner approves a pending proposal
- **THEN** the report gets a new version with source `watch` holding the proposed report, and the proposal is gone

#### Scenario: Not yet approved

- **WHEN** a proposal is pending
- **THEN** the report's versions and its share link show the report as it was

#### Scenario: Dismiss

- **WHEN** the owner dismisses a proposal
- **THEN** no version is added and its findings are not raised again

### Requirement: Proposals are private to the owner

Proposals and findings SHALL be served only to the report's signed-in owner. Without a session the
request SHALL get 401; another user's, an anonymous, an expired, a missing or a non-uuid report
SHALL get 404. A share link SHALL never show them.

#### Scenario: Another user's proposal

- **WHEN** a signed-in user approves a proposal of another user's report
- **THEN** the response is 404 and nothing changes

#### Scenario: Shared report

- **WHEN** anyone opens a report with a pending proposal through its share link
- **THEN** the page shows neither the proposal nor the findings

### Requirement: Investigations are limited in code

A report SHALL get at most one investigation every 3 days, a user at most 3 a day and all users
together at most 100 a day. When the daily total is reached, reports checked longest ago SHALL go
first and the rest SHALL wait for the next run. Each investigation SHALL have a limit on model
calls and tokens.

#### Scenario: Within 3 days

- **WHEN** a report was investigated 2 days ago and a new finding is raised
- **THEN** the finding is shown and no investigation starts

#### Scenario: User's daily limit

- **WHEN** a user's fourth watched report gets a new finding on a day with 3 investigations for them
- **THEN** the finding is shown and no investigation starts that day

#### Scenario: Step limit

- **WHEN** the agent keeps calling tools past its model call limit
- **THEN** the investigation stops with no proposal

### Requirement: A run is bounded

The run SHALL start once a day, stop after 30 minutes and leave the remaining reports to the next
run. It SHALL fetch each package@version at most once per run, with about 5 outside calls at a
time, and keep fetched data in memory for that run only.

#### Scenario: Shared package

- **WHEN** three watched reports rank the same package version
- **THEN** the run fetches its npm and OSV data once

#### Scenario: Time limit

- **WHEN** a run reaches 30 minutes
- **THEN** it stops checking, and the reports not checked are checked first the next day

### Requirement: Watch AI calls are recorded and do not use up reports

Each AI call of an investigation SHALL write a row to `ai_usage` with the owner, the report and a
watch step name. These rows SHALL not count toward the user's daily reports or chat turns.

#### Scenario: Investigation recorded

- **WHEN** an investigation makes 3 model calls and one comparison
- **THEN** 4 `ai_usage` rows carry the user and report, and the user's reports today are unchanged

### Requirement: Watch logs and traces hold no user content

Each investigation SHALL be one trace. Logs and traces of the run SHALL hold report ids, counts,
tool names, tokens and cost, and SHALL never hold the need, tool inputs, tool results, model
messages or a user id; the URLs of fetch spans hold the public package name, as every report's do.

#### Scenario: Trace of an investigation

- **WHEN** an investigation runs
- **THEN** its trace has a span per model call and tool call with no attribute holding a tool input, a tool result or message text

### Requirement: Watch data is deleted with the report and the account

The switch, snapshot, findings, memory and proposal of a report SHALL be deleted when the report is
deleted, expires or its owner deletes their account.

#### Scenario: Report deleted

- **WHEN** the owner deletes a watched report with a pending proposal
- **THEN** no row of its snapshot, findings, memory or proposal remains

#### Scenario: Account deleted

- **WHEN** a user with watched reports deletes their account
- **THEN** no watch row refers to them or their reports

### Requirement: The watch card leads with the proposal's recommendation

While a proposal is pending, the watch card SHALL show it first, above the packages' findings,
apart from them. When its rank 1 package differs from the latest version's, it SHALL read "A
different package now ranks first: <name> <version>"; otherwise "<name> still ranks first in a
fresh comparison". It SHALL show the proposal's summary with its evidence, the ranking changes,
"Approve the new ranking" and "Dismiss", and the full proposed report on request (decided by the
user on 2026-12-07).

#### Scenario: Another package ranks first

- **WHEN** the report ranks axios first and the pending proposal ranks undici first
- **THEN** the card leads with "A different package now ranks first: undici <version>", the
  proposal's summary, the ranking changes and "Approve the new ranking", above the axios findings

#### Scenario: No proposal

- **WHEN** a report has open findings and no pending proposal
- **THEN** the card shows only the packages' findings, each with its update line

### Requirement: The card merges the two recommendations when they agree

When a pending proposal keeps the same rank 1 package and ranks every package with open findings at
its latest version, the card SHALL show one recommendation instead of two: the update line reading
"Update <package> to <latest>", the ranking changes, "Approve the update" and "Dismiss", and no
separate "Update the current packages" button (decided by the user on 2026-12-07).

#### Scenario: Proposal is the update

- **WHEN** axios 0.21.1 has findings and the pending proposal ranks axios 1.22.0 first
- **THEN** the card shows one block, "Update axios to 1.22.0", with "Approve the update", and no
  "A different package now ranks first"

### Requirement: The owner updates the current packages

The update line SHALL offer "Update the current packages" when the latest version fixes at least
one finding and the card shows no merged recommendation. It SHALL add a new version comparing only
the packages the latest version ranks, each at its latest version, written by the comparison call
with the same grounding check and no agent. It SHALL be for the owner only, behind the `watch`
flag (decided by the user on 2026-12-07).

#### Scenario: Update

- **WHEN** the owner of a report ranking axios 0.21.1 and got 7.0.0 clicks "Update the current
  packages"
- **THEN** the report gets a new version comparing axios and got at their latest versions, and no
  other package

#### Scenario: Not the owner

- **WHEN** another signed-in user asks to update the report's packages
- **THEN** the response is 404 and no AI call is made

#### Scenario: Pending proposal

- **WHEN** the owner updates the current packages while a proposal is pending
- **THEN** the proposal is gone after the new version is added
