## MODIFIED Requirements

### Requirement: Tool set

The server SHALL offer exactly these tools to agents: `searchPackages`, `getPackageData`,
`checkVulnerabilities`, `listReports`, `getReport` and `saveReportVersion`. Each SHALL have a
name, a description, an input schema and a typed result. `createReport` SHALL NOT be one of them.

#### Scenario: Listing the tools

- **WHEN** the tool set is read
- **THEN** it holds those six tools, each with a name, a description and an input schema

## ADDED Requirements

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
