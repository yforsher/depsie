# Spec Delta

## MODIFIED Requirements

### Requirement: The privacy note describes what is stored

The privacy note SHALL say what is stored for anonymous and signed-in use, for how long, who can
open it, and how to delete a report or revoke a link, and that the only cookie is the session
cookie set after signing in (with the short-lived sign-in state cookie), needed for sign-in to
work. The anonymous storage text SHALL be shown only while `report-links` is on for the visitor,
and the signed-in text only while sign-in exists; otherwise the note SHALL keep saying that no
report is stored. While `chat` is on for the visitor, the note SHALL say that chat messages are
stored with their report, deleted with it and with the account, and should not contain a pasted
package.json or anything private.

#### Scenario: report-links on

- **WHEN** a visitor opens the privacy note while `report-links` is on
- **THEN** it says anonymous reports are kept 10 days, or 30 with a link, that anyone with the link can open and delete it, and that there are no cookies without signing in

#### Scenario: Flags off

- **WHEN** a visitor opens the privacy note while both flags are off
- **THEN** it says that no report is stored, as today

#### Scenario: Chat on

- **WHEN** a signed-in user with `chat` on opens the privacy note
- **THEN** it says chat messages are stored with their report and deleted with it, and not to paste a package.json or anything private into the chat
