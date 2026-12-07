## MODIFIED Requirements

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

## ADDED Requirements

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
