# api-keys Specification

## Purpose

Personal API keys that let a signed-in user connect an AI agent to Depsie through MCP: created
and revoked on the account page, shown once, stored only as a hash and deleted with the account.

## Requirements

### Requirement: Signed-in users create API keys

A signed-in user for whom `mcp` and `accounts` are on SHALL be able to create a personal API key
with a name of 1 to 50 characters. The key SHALL be random with at least 128 bits of entropy, start
with a fixed `depsie_` prefix so it can be recognised, and be returned once, in the creation
response only. Without a session the routes SHALL answer 401; while `mcp` is off for the caller
they SHALL answer 404.

#### Scenario: Creating a key

- **WHEN** a signed-in user creates a key named "laptop"
- **THEN** the response holds the full key once, and later reads of the key list do not contain it

#### Scenario: Not signed in

- **WHEN** a request without a session tries to create a key
- **THEN** the response is 401 and no key is created

#### Scenario: Flag off

- **WHEN** `mcp` is off and a signed-in user tries to create a key
- **THEN** the response is 404

### Requirement: Keys are stored hashed

The server SHALL store only a SHA-256 hash of each key, with the user, the name and the creation
time, never the key itself. A presented key SHALL be checked by its hash.

#### Scenario: Stored row

- **WHEN** a key is created
- **THEN** its row holds the hash, user, name and creation time, and the key itself appears in no column

### Requirement: Users list and revoke their keys

A signed-in user SHALL be able to list their own keys (id, name, creation time, never the key or
its hash) and revoke any of them. A revoked key SHALL stop working on the next request. Revoking
a key that is not the caller's, or does not exist, SHALL answer 404.

#### Scenario: Listing

- **WHEN** a user with two keys lists their keys
- **THEN** both are listed by name and creation time, and another user's keys are not

#### Scenario: Revoking

- **WHEN** a user revokes a key
- **THEN** the next MCP request with that key gets 401

#### Scenario: Another user's key

- **WHEN** a user tries to revoke another user's key by its id
- **THEN** the response is 404 and the key keeps working

### Requirement: Keys are deleted with the account

Deleting an account SHALL delete all of its API keys.

#### Scenario: Account deleted

- **WHEN** a user with a key deletes their account
- **THEN** their key rows are gone and the key gets 401

### Requirement: API keys panel

The account page SHALL show an API keys panel while `mcp` is on for the user: the list of keys with
a Revoke button each, a form to create a key by name, the new key shown once with a copy button and
a note that it will not be shown again, and a link to the setup guide. With no key, the panel SHALL
show numbered setup steps (create a key, run the command, ask Claude Code). After a key is created,
the panel SHALL show the ready command, `claude mcp add --transport http depsie
<this site>/api/mcp --header "Authorization: Bearer <the new key>"`, with a Copy command button.
With at least one key, it SHALL show the command for another computer with `<your key>` in place
of a key, and example requests. While `mcp` is off for the user the panel SHALL not be shown.

#### Scenario: Flag on

- **WHEN** a signed-in user with `mcp` on opens `/account`
- **THEN** the API keys panel is shown with their keys

#### Scenario: Flag off

- **WHEN** a signed-in user with `mcp` off opens `/account`
- **THEN** no API keys panel is shown

#### Scenario: New key shown once

- **WHEN** the user creates a key and then reloads the page
- **THEN** the key was shown after creation, and after the reload only its name and date are shown

#### Scenario: Ready command

- **WHEN** the user creates a key
- **THEN** the panel shows the `claude mcp add` command with this site's `/api/mcp` address and the
  new key, and Copy command copies exactly that command

#### Scenario: Setup steps without a key

- **WHEN** a user with no key opens `/account`
- **THEN** the panel shows the numbered setup steps

#### Scenario: Another computer

- **WHEN** a user with a key opens `/account`
- **THEN** the panel shows the command with `<your key>` and example requests, and no key value
