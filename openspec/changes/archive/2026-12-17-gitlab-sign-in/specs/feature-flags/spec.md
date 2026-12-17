# Spec Delta

## ADDED Requirements

### Requirement: GitLab sign-in has its own flag

The `gitlab` flag SHALL be off, on, or a comma-separated list of GitLab logins (compared without
regard to case). GitLab sign-in SHALL be possible only while `gitlab` is on or a list and `accounts`
is `on`. While `gitlab` is a list, sign-in with GitLab SHALL succeed only for a listed GitLab login.

#### Scenario: Flag off

- **WHEN** `gitlab` is off and a client tries to start sign-in with GitLab
- **THEN** the server refuses it, and sign-in with GitHub works as before

#### Scenario: Accounts is a list

- **WHEN** `gitlab` is `on` and `accounts` is `alice`
- **THEN** sign-in with GitLab is not possible

#### Scenario: Listed login

- **WHEN** `gitlab` is `alice` and the GitLab user `Alice` signs in
- **THEN** sign-in succeeds

#### Scenario: Unlisted login

- **WHEN** `gitlab` is `alice` and the GitLab user `mallory` completes GitLab's consent screen
- **THEN** no user or session is created and `mallory` is returned to the sign-in page with an error

### Requirement: GitHub and GitLab logins are never mixed

A list of GitHub logins SHALL match only a user's GitHub login, and the `gitlab` list only a GitLab
login, since the same login on the two sites can belong to different people.

#### Scenario: Same login on GitLab

- **WHEN** `mcp` is `alice` and a user whose GitLab login is `alice`, with no GitHub login, calls a route behind `mcp`
- **THEN** the server returns 404, and `GET /api/features` does not list `mcp` for them

#### Scenario: Same login on GitHub

- **WHEN** `gitlab` is `alice` and the GitHub user `alice` calls `GET /api/features`
- **THEN** the response does not list `gitlab`

### Requirement: No GitLab button while gitlab is a list

`GET /api/features` SHALL list `gitlab` only while GitLab sign-in is on for everyone, and SHALL
report `gitlabSignIn: true` whenever it is possible. The client SHALL show the GitLab button when
`gitlab` is listed, and otherwise only at `/signin?provider=gitlab` while `gitlabSignIn` is true.

#### Scenario: On for everyone

- **WHEN** `gitlab` and `accounts` are on and a visitor opens `/signin`
- **THEN** the GitLab button is shown

#### Scenario: List, normal sign-in page

- **WHEN** `gitlab` is a list and a visitor opens `/signin`
- **THEN** no GitLab button is shown

#### Scenario: List, test link

- **WHEN** `gitlab` is a list and a visitor opens `/signin?provider=gitlab`
- **THEN** the GitLab button is shown

#### Scenario: Off, test link

- **WHEN** `gitlab` is off and a visitor opens `/signin?provider=gitlab`
- **THEN** no GitLab button is shown

## MODIFIED Requirements

### Requirement: Flags are set per environment

Each flag SHALL be read from an environment variable `FEATURE_<NAME>` (the flag name in upper
case with dashes as underscores). A flag SHALL be on only when its variable is `on`, and off
otherwise, including when the variable is unset. The `accounts`, `mcp`, `chat` and `watch` flags
SHALL also accept a comma-separated list of GitHub logins (compared without regard to case): any
value other than `on`, `off`, unset or empty is such a list, and the flag is then on only for
signed-in users with one of those logins, and off for everyone else. The `gitlab` flag SHALL accept
a list of GitLab logins in the same way. The known flags are `report-links`, `accounts`, `gitlab`,
`mcp`, `chat` and `watch`.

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
