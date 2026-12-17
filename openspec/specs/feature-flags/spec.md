# feature-flags Specification

## Purpose

Lets a feature ship to production hidden, and be turned on per environment without a code
change, so unfinished features never reach users.

## Requirements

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

### Requirement: Routes behind an off flag do not exist

A server route behind a flag SHALL return 404, the same as an unknown API path, while its flag
is off, and SHALL work normally while the flag is on. While `accounts` is a list of logins, its
routes SHALL work only for the listed users, sign-in SHALL succeed only for a listed login, and
everyone else SHALL get the same 404 or a refused sign-in with no account created.

#### Scenario: Flag off

- **WHEN** a client calls a route behind the `accounts` flag and the flag is off
- **THEN** the server returns 404

#### Scenario: Flag on

- **WHEN** a client calls a route behind the `accounts` flag and the flag is on
- **THEN** the route handles the request

#### Scenario: Listed login signs in

- **WHEN** `accounts` is `alice` and `alice` signs in through `/signin`
- **THEN** sign-in succeeds and her routes work

#### Scenario: Unlisted login signs in

- **WHEN** `accounts` is `alice` and `mallory` completes GitHub sign-in
- **THEN** no user or session is created and `mallory` is returned to `/signin` with an error

### Requirement: The server lists the enabled flags

`GET /api/features` SHALL return the names of the flags that are on for the caller, and only
those. A flag on for a list of logins SHALL be listed only for a signed-in listed user.

#### Scenario: One flag on

- **WHEN** only `accounts` is on and a client calls `GET /api/features`
- **THEN** the response has `"enabled": ["accounts"]`

#### Scenario: No flag on

- **WHEN** no flag is on and a client calls `GET /api/features`
- **THEN** the response has `"enabled": []`

#### Scenario: List of logins

- **WHEN** `accounts` is `alice`, and `alice` signed in and an anonymous visitor each call
  `GET /api/features`
- **THEN** `alice` gets `"enabled": ["accounts"]` and the visitor gets `"enabled": []`

### Requirement: The client hides UI behind an off flag

The client SHALL show UI behind a flag only when `GET /api/features` lists that flag. While the
list is loading, or if the call fails, the UI SHALL stay hidden.

#### Scenario: Flag off

- **WHEN** the features list does not include `accounts`
- **THEN** no UI behind `accounts` is rendered

#### Scenario: Flag on

- **WHEN** the features list includes `accounts`
- **THEN** the UI behind `accounts` is rendered

#### Scenario: List not loaded

- **WHEN** the features call is still pending or has failed
- **THEN** no UI behind any flag is rendered, and the anonymous flow works as before

### Requirement: No sign-in button while accounts is a list

While `accounts` is a list of logins, the client SHALL show no sign-in button. The sign-in page at
`/signin` SHALL be shown only while sign-in is possible (`accounts` on or a list), which
`GET /api/features` reports as `signIn: true`; otherwise `/signin` redirects home.

#### Scenario: Anonymous visitor on the live URL

- **WHEN** `accounts` is a list and an anonymous visitor opens the app
- **THEN** no sign-in button or account UI is shown, and the app looks as it does with the flag off

#### Scenario: Sign-in page by URL

- **WHEN** `accounts` is a list and a visitor opens `/signin`
- **THEN** the sign-in page is shown

#### Scenario: Sign-in page with the flag off

- **WHEN** `accounts` is off and a visitor opens `/signin`
- **THEN** they are redirected to `/`, with no sign-in UI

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
