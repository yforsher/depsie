# agent-tools Specification

## Purpose

Gives agents and the MCP server one set of tools over the existing package data and saved reports,
with input checks and ownership rules enforced in code rather than by the model.

## Requirements

### Requirement: Tool set

The server SHALL offer exactly these tools to agents: `searchPackages`, `getPackageData`,
`checkVulnerabilities`, `listReports`, `getReport` and `saveReportVersion`. Each SHALL have a
name, a description, an input schema and a typed result. `createReport` SHALL NOT be one of them.

#### Scenario: Listing the tools

- **WHEN** the tool set is read
- **THEN** it holds those six tools, each with a name, a description and an input schema

### Requirement: Input is validated before a tool runs

Every tool SHALL validate its input against its schema before doing any work. Invalid input SHALL
fail with an error that names the problem, and SHALL make no outside call, AI call or database
write.

#### Scenario: Invalid input

- **WHEN** `getPackageData` is called without a package name
- **THEN** it fails with an input error and no outside call is made

### Requirement: Context is set by the server

Every tool SHALL run with a context set by the server: the signed-in user's id, the report id
and the source a saved version records. No tool input SHALL set the user, and only the context
SHALL decide which report `saveReportVersion` writes to.

#### Scenario: Input names another user

- **WHEN** a tool is called with an input that carries a user id
- **THEN** the input is rejected or the field is ignored, and the tool acts for the context's user only

### Requirement: Search packages

`searchPackages` SHALL take search keywords and return the names of matching npm packages, with
the same search and weekly download floor the report pipeline uses. It SHALL make no AI call.

#### Scenario: Search

- **WHEN** `searchPackages` is called with "date formatting"
- **THEN** it returns the npm search result names that pass the download floor

### Requirement: Get package data

`getPackageData` SHALL take a package name and an optional version (latest when omitted) and
return the same per-source package data the report pipeline fetches, with each source, its page
and fetch date, or the reason a source is unavailable. It SHALL make no AI call.

#### Scenario: Known package

- **WHEN** `getPackageData` is called with "dayjs" and no version
- **THEN** it returns the latest version's data grouped by source, each with its fetch date

#### Scenario: Unknown package

- **WHEN** `getPackageData` is called with a name npm does not know
- **THEN** it fails with a not found error

#### Scenario: Unknown version or range

- **WHEN** `getPackageData` or `checkVulnerabilities` is called with a version npm does not have, or with a range such as `^6.0.0`
- **THEN** it fails with a not found error, and no vulnerability answer is given for it

#### Scenario: Name that is not an npm package name

- **WHEN** a tool is called with a package name holding a path, query or fragment, such as `react/../lodash`
- **THEN** it fails with an input error before any outside call

### Requirement: Check vulnerabilities

`checkVulnerabilities` SHALL take a package name and an optional version (latest when omitted)
and return the known vulnerabilities from OSV for that version, with the source, its page and
the fetch date, or the reason OSV is unavailable. It SHALL make no AI call.

#### Scenario: Vulnerabilities found

- **WHEN** `checkVulnerabilities` is called for a version OSV lists vulnerabilities for
- **THEN** it returns each vulnerability's id, summary, severity and aliases, with the fetch date

### Requirement: Get report

`getReport` SHALL take a report id and an optional version and return that report, as the
report's owner sees it, only when the context's user owns it and it has not expired. Anything
else SHALL read as not found, the same for every case.

#### Scenario: Own report

- **WHEN** the context's user calls `getReport` with the id of their saved report
- **THEN** it returns the latest version with the version list

#### Scenario: Another user's report

- **WHEN** the context's user calls `getReport` with the id of a report another user owns
- **THEN** it fails with the same not found error as a missing report, and returns no report data

### Requirement: Save report version from package names

`saveReportVersion` SHALL take 1 to 5 distinct package names and no report text. It SHALL fetch
the latest data for each, run the existing comparison with the report's saved need and framework,
apply the same checks as a pipeline report and append the result as a new version with the
context's source.

#### Scenario: Saving a version

- **WHEN** the owner's context calls `saveReportVersion` with two known package names
- **THEN** a new version comparing exactly those packages is appended, with the context's source, and returned

#### Scenario: Too many packages

- **WHEN** `saveReportVersion` is called with 6 package names
- **THEN** it fails with an input error and nothing is fetched or saved

#### Scenario: Unknown package

- **WHEN** one of the names is not on npm
- **THEN** it fails with a not found error naming it, and no AI call is made and nothing is saved

#### Scenario: Rejected comparison

- **WHEN** the comparison output cites a field that was not fetched
- **THEN** it fails as a pipeline report would, and no version is saved

### Requirement: Save only to the context's own report

`saveReportVersion` SHALL write only to the context's report, and only when the context's user
owns it and it has not expired; otherwise it SHALL fail with not found before any outside call
or AI call.

#### Scenario: Report not owned

- **WHEN** `saveReportVersion` runs with a context whose report belongs to another user
- **THEN** it fails with not found, makes no AI call and saves nothing

### Requirement: One implementation

The report pipeline SHALL use the same search, package data and vulnerability functions as the
tools, and its reports, refreshes and endpoints SHALL behave as before.

#### Scenario: Existing reports

- **WHEN** the existing report, refresh and endpoint tests run on top of the tool layer
- **THEN** they pass unchanged

### Requirement: List reports

`listReports` SHALL take no input and return the context user's unexpired reports, most recently
updated first, each with its id, need, framework, latest version time, version count and whether
it is shared. It SHALL return no other user's report and make no outside call or AI call.

#### Scenario: Own reports

- **WHEN** the context's user has two saved reports and another user has one
- **THEN** `listReports` returns the two, most recently updated first

#### Scenario: Unexpected input

- **WHEN** `listReports` is called with an input that carries a field, such as a user id
- **THEN** it fails with an input error and returns no report
