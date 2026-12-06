# Spec Delta

## MODIFIED Requirements

### Requirement: Reports are saved with their versions

Every report SHALL be saved when it is generated: a signed-in user's report while `accounts` is on
for them, and an anonymous report while `report-links` is on; otherwise nothing SHALL be saved, as
today. A saved report SHALL keep its need, framework and sent dependencies, and its versions. A
change to a report SHALL append a version and never edit an earlier one.

#### Scenario: Version contents

- **WHEN** a version is saved
- **THEN** it holds the report, the schema version it was saved with, its source (`pipeline`, `refresh`, `chat`, `agent` or `watch`) and its creation time

#### Scenario: Anonymous report with report-links on

- **WHEN** an anonymous visitor gets a report while `report-links` is on
- **THEN** the report is saved with no user and version 1 with source `pipeline`, and the response carries its id and deletion date

#### Scenario: Signed-in report

- **WHEN** a signed-in user for whom `accounts` is on gets a report
- **THEN** the report is saved to that user with version 1, and the response carries its id and deletion date

#### Scenario: Flags off

- **WHEN** an anonymous visitor gets a report while `report-links` is off
- **THEN** nothing is saved and the response has no saved report

#### Scenario: Approved watch proposal

- **WHEN** the owner approves a watch proposal
- **THEN** a version with source `watch` is appended, and the version list shows it as "watch"

### Requirement: The privacy note describes what is stored

The privacy note SHALL say what is stored for anonymous and signed-in use, for how long, who can
open it, and how to delete a report or revoke a link, and that the only cookie is the session
cookie set after signing in (with the short-lived sign-in state cookie), needed for sign-in to
work. The anonymous storage text SHALL be shown only while `report-links` is on for the visitor,
and the signed-in text only while sign-in exists; otherwise the note SHALL keep saying that no
report is stored. While `chat` is on for the visitor, the note SHALL say that chat messages are
stored with their report, deleted with it and with the account, and should not contain a pasted
package.json or anything private. While `watch` is on for the visitor, the note SHALL say that a
watched report keeps a snapshot of its packages' public facts, its findings and a pending
proposal, all deleted with the report and with the account.

#### Scenario: report-links on

- **WHEN** a visitor opens the privacy note while `report-links` is on
- **THEN** it says anonymous reports are kept 10 days, or 30 with a link, that anyone with the link can open and delete it, and that there are no cookies without signing in

#### Scenario: Flags off

- **WHEN** a visitor opens the privacy note while both flags are off
- **THEN** it says that no report is stored, as today

#### Scenario: Chat on

- **WHEN** a signed-in user with `chat` on opens the privacy note
- **THEN** it says chat messages are stored with their report and deleted with it, and not to paste a package.json or anything private into the chat

#### Scenario: Watch on

- **WHEN** a signed-in user with `watch` on opens the privacy note
- **THEN** it says what the watch keeps for a watched report, that it holds only public package facts besides the report, and that it is deleted with the report and the account
