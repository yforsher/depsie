# Spec Delta

## MODIFIED Requirements

### Requirement: Flags are set per environment

Each flag SHALL be read from an environment variable `FEATURE_<NAME>` (the flag name in upper
case with dashes as underscores). A flag SHALL be on only when its variable is `on`, and off
otherwise, including when the variable is unset. The `accounts`, `mcp`, `chat` and `watch` flags
SHALL also accept a comma-separated list of GitHub logins (compared without regard to case): any
value other than `on`, `off`, unset or empty is such a list, and the flag is then on only for
signed-in users with one of those logins, and off for everyone else. The known flags are
`report-links`, `accounts`, `mcp`, `chat` and `watch`.

#### Scenario: Variable set to on

- **WHEN** the server starts with `FEATURE_ACCOUNTS=on`
- **THEN** the `accounts` flag is on

#### Scenario: Variable unset

- **WHEN** the server starts without `FEATURE_REPORT_LINKS`
- **THEN** the `report-links` flag is off

#### Scenario: Any other value

- **WHEN** the server starts with `FEATURE_REPORT_LINKS=true`
- **THEN** the `report-links` flag is off

#### Scenario: Off

- **WHEN** the server starts with `FEATURE_ACCOUNTS=off`
- **THEN** the `accounts` flag is off, not a list with the login `off`

#### Scenario: List of logins

- **WHEN** the server starts with `FEATURE_ACCOUNTS=alice,bob`
- **THEN** the `accounts` flag is on for signed-in users `alice` and `bob` only

#### Scenario: MCP for a list of logins

- **WHEN** the server starts with `FEATURE_MCP=alice`
- **THEN** the `mcp` flag is on for `alice` only, by session or by her API key, and `GET /api/features` lists it only for her

#### Scenario: Chat for a list of logins

- **WHEN** the server starts with `FEATURE_CHAT=alice`
- **THEN** the `chat` flag is on for the signed-in user `alice` only, and `GET /api/features` lists it only for her

#### Scenario: Watch for a list of logins

- **WHEN** the server and the watch job start with `FEATURE_WATCH=alice`
- **THEN** the `watch` flag is on for the signed-in user `alice` only, `GET /api/features` lists it only for `alice`, and the run checks only the watched reports of `alice`
