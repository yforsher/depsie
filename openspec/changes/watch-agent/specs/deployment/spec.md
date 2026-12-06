# Spec Delta

## ADDED Requirements

### Requirement: The watch job is built and checked with each release

Each release SHALL build the watch job's own image from the same commit as the app image, after
the same migration step, and SHALL run it once in check mode before promotion. The check SHALL
read the job's secrets, connect to the database, load the agent and fetch one public package from
npm and OSV, with no AI call and no write. A failed check SHALL fail the release.

#### Scenario: Check passes

- **WHEN** a release builds the app and watch images and the check succeeds
- **THEN** the release goes on to the smoke test and promotion

#### Scenario: Check fails

- **WHEN** the watch image cannot connect to the database in check mode
- **THEN** the release fails, the candidate gets no traffic and the watch job keeps its image

### Requirement: The app image does not hold the agent framework

The app image SHALL not install the watch job's agent framework or its dependencies.

#### Scenario: App image contents

- **WHEN** the app image is built
- **THEN** it holds no `@google/adk` package

### Requirement: The watch job runs only promoted code

The watch job SHALL be pointed at a new image only when the app revision of the same commit
receives all traffic, whether promoted by the release or later by `pnpm promote`.

#### Scenario: Held release

- **WHEN** a release is held and not yet promoted
- **THEN** the watch job keeps the image of the revision still serving

#### Scenario: Promoted later

- **WHEN** the owner runs `pnpm promote` for a held release
- **THEN** the watch job is pointed at that commit's watch image

### Requirement: The watch job follows a rollback

The documented rollback SHALL also point the watch job at the watch image of the commit traffic
goes back to, with no rebuild.

#### Scenario: Rolling back with the watch

- **WHEN** traffic is sent back to the previous revision and the documented watch step runs
- **THEN** the watch job runs the watch image of that revision's commit

### Requirement: A failed watch run sends an alert

A scheduled watch run that fails SHALL send an email alert to the operator.

#### Scenario: Run fails

- **WHEN** a scheduled watch run ends with an error
- **THEN** the operator gets an email naming the job
