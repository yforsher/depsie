# mcp-server Specification

## Purpose

A remote MCP endpoint that lets a user's AI agent search packages, read package data and the
user's reports, and create reports under the user's account and limits, with the server
filtering dependencies and enforcing ownership and limits in code; and how the app offers it.

## Requirements

### Requirement: Remote MCP endpoint

The server SHALL offer a remote MCP endpoint over Streamable HTTP at `/api/mcp` while the `mcp`
flag is not off. It SHALL expose exactly the tools `searchPackages`, `getPackageData`,
`checkVulnerabilities`, `listReports`, `getReport` and `createReport`, with the same names,
descriptions and input schemas as the tool layer, and `createReport` as described below. It SHALL
NOT expose `saveReportVersion` or any other tool that writes a report version.

#### Scenario: Listing the tools

- **WHEN** an MCP client with a valid key lists the tools
- **THEN** it gets those six tools and no `saveReportVersion`

#### Scenario: Calling saveReportVersion

- **WHEN** an MCP client calls a tool named `saveReportVersion`
- **THEN** the call fails as an unknown tool, and nothing is fetched or saved

### Requirement: Calls need a valid API key

Every request to the MCP endpoint SHALL carry `Authorization: Bearer <key>` with a valid, unrevoked
API key. Without one, the endpoint SHALL answer 401 and run no tool. A valid key SHALL be accepted
only while its user exists and the `mcp` and `accounts` flags are on for that user's login;
otherwise the endpoint SHALL answer 404, as an unknown path.

#### Scenario: No key

- **WHEN** a request to the MCP endpoint has no `Authorization` header
- **THEN** the response is 401 and no tool runs

#### Scenario: Revoked key

- **WHEN** a request carries a key its user has revoked
- **THEN** the response is 401 and no tool runs

#### Scenario: Unknown key

- **WHEN** a request carries a key that was never issued
- **THEN** the response is 401 and no tool runs

#### Scenario: Flag off for the key's user

- **WHEN** `mcp` is a list of logins without the key's user and a request carries their valid key
- **THEN** the response is 404

#### Scenario: Flag off

- **WHEN** `mcp` is off and any request is sent to `/api/mcp`
- **THEN** the response is 404

### Requirement: Calls run as the key's user

Every tool called through MCP SHALL run with the key's user as its context user. No tool input
SHALL choose the user. `listReports` and `getReport` SHALL return only that user's unexpired
reports; another user's report SHALL read as not found.

#### Scenario: Own reports

- **WHEN** a user with two saved reports calls `listReports` through MCP
- **THEN** it returns those two reports, most recently updated first, and no other user's report

#### Scenario: Another user's report

- **WHEN** a user calls `getReport` through MCP with the id of another user's report
- **THEN** the call fails with the same not found message as a missing report

### Requirement: Same result as a direct call

A tool called through MCP SHALL return the same result as the same tool called directly with the
same input and context, as JSON text. A tool error (invalid input, not found, a limit, a failed
npm or AI step) SHALL be returned as a tool error result with its message, not as an HTTP error.
Any other failure SHALL return a generic tool error message, since such a message can hold the
input.

#### Scenario: Package data through MCP

- **WHEN** `getPackageData` is called through MCP for "dayjs" with the outside calls answered by fixtures
- **THEN** the result equals the result of calling the tool directly

#### Scenario: Invalid input

- **WHEN** `getPackageData` is called through MCP without a package name
- **THEN** the call returns a tool error naming the problem, and no outside call is made

### Requirement: Create a report through MCP

`createReport` SHALL take a need, a framework and optional dependencies, validated with the same
rules as the report form, run the existing report pipeline, save the report to the key's user as
version 1 with source `pipeline`, and return the report with its id and the link to its page. The
report SHALL appear in the user's report history, and its AI calls SHALL be recorded in `ai_usage`
for that user and that report, so it appears on the usage page as one report.

#### Scenario: Report created

- **WHEN** a user calls `createReport` through MCP with a need and a framework
- **THEN** the report is returned with its id and page link, appears in `GET /api/reports` for that user, and today's report count on the usage page grows by one

#### Scenario: Invalid need

- **WHEN** `createReport` is called with an empty need
- **THEN** it returns a tool error, makes no AI call and saves nothing

#### Scenario: Pipeline fails

- **WHEN** the comparison output cites a field that was not fetched
- **THEN** `createReport` returns a tool error with the same message as the form would show, and saves nothing

### Requirement: Dependencies are filtered on the server

Dependencies sent to `createReport` SHALL be filtered on the server with the same rules as the
browser: a scoped package whose scope is not in the allowlist, and an entry whose range is not a
semver range or dist-tag (for example `git+ssh:`, `file:`, `workspace:` or a URL), SHALL be
dropped before the pipeline sees them and SHALL NOT be saved with the report. The result SHALL list
each dropped entry's name and the reason.

#### Scenario: Unfiltered dependencies

- **WHEN** `createReport` is called with `react@^19.0.0`, `@acme/internal@^1.0.0` and `tool@file:../tool`
- **THEN** only `react` reaches the pipeline and the saved report, and the result lists `@acme/internal` and `tool` as not sent, with their reasons

### Requirement: createReport counts as one report

`createReport` SHALL count as one report against the user's hourly report limit and daily report
cap, shared with the form and refresh. When either is reached, it SHALL return a tool error saying
so and SHALL make no AI call. When the database cannot be reached for the cap check, it SHALL
return a tool error that reports are unavailable and make no AI call.

#### Scenario: Daily cap reached

- **WHEN** a user has run 10 reports today through the form and calls `createReport` through MCP
- **THEN** it returns a tool error that the daily limit was reached, and no AI call is made

#### Scenario: Hourly limit shared

- **WHEN** a user has made 10 reports in the last hour through MCP and asks for a report through the form
- **THEN** the form gets 429

### Requirement: Tool calls without AI are limited per hour

Every MCP tool call other than `createReport` SHALL count toward a per-user limit of 60 calls per
hour, kept in server memory and never stored. A call over the limit SHALL return a tool error
naming the limit, and SHALL make no outside call. These calls SHALL NOT count as reports and SHALL
NOT appear on the usage page.

#### Scenario: 61st call in an hour

- **WHEN** a user has made 60 non-report tool calls through MCP in the last hour and calls `searchPackages`
- **THEN** it returns a tool error naming the limit of 60 per hour, and npm is not called

#### Scenario: Another user

- **WHEN** one user has reached the limit and another user calls `searchPackages`
- **THEN** the call runs

#### Scenario: Usage page unchanged

- **WHEN** a user has made 20 `getPackageData` calls through MCP today and no report
- **THEN** the usage page shows 0 reports and no tokens for today

### Requirement: MCP calls are logged without their input

Each MCP tool call SHALL produce a log line and a span with the tool name and whether it
succeeded, and SHALL NOT hold the tool input, the need, dependency names, the API key or a user id.
The spans of the outside fetches a tool makes MAY hold the public package name in their URL, as
the fetches of every report do (accepted by the user on 2026-12-02); no span SHALL hold the key.

#### Scenario: A call is traced

- **WHEN** `checkVulnerabilities` is called through MCP for "dayjs"
- **THEN** the log lines and the tool's span name the tool and its outcome without "dayjs", and no
  span or log line contains the key

### Requirement: Setup guide

The repository SHALL have a setup guide for MCP: how to create a key, how to connect Claude Code
in a repository with it, an example request ("find a date library that fits this project"), that
Claude Code reads package.json locally and sends only what the tools take, that the server filters
dependencies again, and that tool results contain package descriptions written by third parties.
The account page's API keys panel SHALL link to it.

#### Scenario: Reading the guide

- **WHEN** a signed-in user with `mcp` on opens the API keys panel
- **THEN** it links to the setup guide, which covers the points above

### Requirement: MCP is offered in the app

While `mcp` is on for the visitor, the app SHALL tell each visitor what fits where they are, and
SHALL show nothing about MCP while it is off:

- Not signed in (sign-in exists): the home page SHALL invite them to sign in, to keep, refresh and
  share reports and to use Depsie from Claude Code, in the empty result column before any report
  and in one line under a finished report, each linking to the sign-in page. The sign-in page
  SHALL list what an account gives, Depsie in Claude Code included.
- Signed in with no API key: the home page SHALL invite them to set up MCP in the empty result
  column and in one line under a finished report, and the reports page SHALL show the same line,
  each linking to the account page.
- Signed in with at least one key: the home page's empty result column SHALL show example requests
  for Claude Code instead of an invitation, and no invitation SHALL be shown under a report or on
  the reports page.

Having a key counts as using MCP; when a key was last used is not tracked.

#### Scenario: Visitor not signed in

- **WHEN** a visitor who is not signed in opens the home page while `mcp` is on for everyone
- **THEN** the empty result column invites them to sign in, mentioning Claude Code, and links to
  `/signin`, and the same invitation shows under the report they then get

#### Scenario: Sign-in page

- **WHEN** a visitor opens `/signin` while `mcp` is on
- **THEN** the page lists what an account gives, including Depsie in Claude Code

#### Scenario: Signed in without a key

- **WHEN** a signed-in user with `mcp` on and no key opens the home page or `/reports`
- **THEN** an invitation to set up MCP links to `/account`

#### Scenario: Signed in with a key

- **WHEN** a signed-in user with a key opens the home page
- **THEN** the empty result column shows example requests for Claude Code, and neither the home
  page nor `/reports` shows an invitation

#### Scenario: Flag off

- **WHEN** `mcp` is off for the visitor
- **THEN** no invitation, example request or account list item about MCP is shown anywhere
