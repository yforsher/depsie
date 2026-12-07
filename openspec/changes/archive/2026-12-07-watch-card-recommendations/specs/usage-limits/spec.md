## MODIFIED Requirements

### Requirement: Daily report caps

Before a report starts, the server SHALL count today's (UTC) reports, where one report is one
`query_expansion` AI call recorded in `ai_usage`, whether the report then succeeded or failed. A
version made by "Update the current packages", which makes no query expansion call, SHALL count as
one report through its comparison call, recorded under its own source (decided by the user on
2026-12-07). A signed-in user who has run 10 reports today, or any anonymous request once anonymous
use has run 400 reports today, SHALL get 429 with a message saying the daily limit was reached, and
no AI call SHALL be made. No limit SHALL be counted in dollars. The limits SHALL be constants in one
place.

#### Scenario: User cap reached

- **WHEN** a signed-in user has run 10 reports today and asks for an 11th
- **THEN** the response is 429 and no AI call is made, while another signed-in user still gets
  reports

#### Scenario: Failed reports count

- **WHEN** a signed-in user's 10 reports today all failed after the query expansion call and they
  ask for another
- **THEN** the response is 429 and no AI call is made

#### Scenario: Cost does not limit

- **WHEN** a signed-in user has run 1 report today whose AI calls cost more than $1
- **THEN** their next report is allowed

#### Scenario: Anonymous cap reached

- **WHEN** anonymous use has run 400 reports today and an anonymous visitor asks for a report
- **THEN** the response is 429, while a signed-in user under their own cap still gets reports

#### Scenario: New day

- **WHEN** the UTC day changes
- **THEN** the caps count from zero again

#### Scenario: An update counts

- **WHEN** a signed-in user has run 9 reports and 1 update of the current packages today and asks
  for another report
- **THEN** the response is 429 and no AI call is made
