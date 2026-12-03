# Spec Delta

## MODIFIED Requirements

### Requirement: Signed-in users see their usage

`GET /api/usage` SHALL return, for the session's user only and from `ai_usage` only, the reports
run and tokens of each UTC day with usage in the last 30 days, the reports run today and the daily
cap in reports, today's chat turns and the daily cap in turns, and no cost. It SHALL answer 401
without a session and 404 while `accounts` is not on for the caller. `/usage` SHALL show it, with
no dollar amount, linked from the account menu, and redirect like `/account`. The chat turns line
SHALL be shown only while `chat` is on for the user.

#### Scenario: Usage over several days

- **WHEN** a signed-in user made 2 reports yesterday and 1 today
- **THEN** the usage page lists both days with their reports and tokens, and "Today: 1 of 10
  reports"

#### Scenario: Another user's usage

- **WHEN** another user and anonymous visitors also made reports
- **THEN** none of their usage is counted

#### Scenario: No usage

- **WHEN** a signed-in user has made no report in 30 days
- **THEN** the page says there is no usage yet and shows "Today: 0 of 10 reports"

#### Scenario: Not signed in

- **WHEN** a request without a session calls `GET /api/usage`
- **THEN** the response is 401

#### Scenario: Chat turns today

- **WHEN** a signed-in user with `chat` on made 4 chat turns and 1 report today
- **THEN** the usage page shows "Today: 1 of 10 reports" and "Today: 4 of 30 chat turns", and the day's tokens include the turns' tokens

#### Scenario: Chat off

- **WHEN** `chat` is off for the user
- **THEN** the usage page shows no chat turns line
