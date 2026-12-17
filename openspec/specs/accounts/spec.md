# accounts Specification

## Purpose

Lets a developer sign in with GitHub or GitLab so their reports, history and limits belong to them,
while storing as little as possible about them and keeping anonymous use available.

## Requirements

### Requirement: Sign in with GitHub, reading only the email addresses

Sign-in SHALL use GitHub OAuth and SHALL request only the `user:email` scope; name, login and
avatar come from the public profile, which needs no scope. It SHALL never request private profile
data or repository access.

#### Scenario: Consent screen

- **WHEN** a user starts sign-in
- **THEN** GitHub's consent screen asks only for read access to the email addresses

### Requirement: Sign in with GitLab, reading only the profile and email

While GitLab sign-in is possible, a user SHALL be able to sign in with GitLab.com. It SHALL request
only the `openid`, `profile` and `email` scopes, and SHALL never request access to the GitLab API or
to repositories.

#### Scenario: Consent screen

- **WHEN** a user starts sign-in with GitLab
- **THEN** GitLab is asked for the scopes `openid`, `profile` and `email` only

#### Scenario: First sign-in

- **WHEN** a user with a verified email and no Depsie account signs in with GitLab
- **THEN** a user row exists with their GitLab name, login, avatar and email, and no GitHub login

#### Scenario: Renamed on GitLab

- **WHEN** a user changes their GitLab username and signs in with GitLab again
- **THEN** they reach the same Depsie account, which now has the new login

### Requirement: GitLab sign-in needs a verified email

Sign-in with GitLab SHALL be refused when GitLab returns no email or does not say that it is
verified. A refused sign-in SHALL create no user and no session, and SHALL return to the sign-in
page with an error that names GitLab.

#### Scenario: Unverified email

- **WHEN** GitLab returns an email that is not verified
- **THEN** no user, account or session is created, and the sign-in page says that Depsie needs a verified email on the GitLab account

#### Scenario: No email

- **WHEN** GitLab returns no email
- **THEN** sign-in is refused in the same way

### Requirement: One user per verified email

Signing in with a second provider whose verified email equals the email of an existing user SHALL
sign in to that user, keeping their reports, API keys and limits. An unverified email SHALL never
reach an existing user.

#### Scenario: GitHub user signs in with GitLab

- **WHEN** a user who signed up with GitHub signs in with GitLab using the same verified email
- **THEN** they are signed in to the same Depsie account, see their saved reports, and the account has both logins

#### Scenario: GitLab user signs in with GitHub

- **WHEN** a user who signed up with GitLab signs in with GitHub using the same verified email
- **THEN** they are signed in to the same Depsie account, which has both logins

#### Scenario: Same email, not verified

- **WHEN** someone signs in with GitLab using the email of an existing user, and GitLab does not say it is verified
- **THEN** sign-in is refused and the existing user is unchanged

#### Scenario: Different emails

- **WHEN** a GitHub user signs in with GitLab using a different verified email
- **THEN** a separate Depsie account is created

### Requirement: A sign-in that breaks returns to the sign-in page

When sign-in with GitHub or GitLab fails for an unexpected reason after the user returns from the
provider, the server SHALL send the user back to the sign-in page with an error, and SHALL NOT log
their email, name, login or user id.

#### Scenario: The provider does not answer

- **WHEN** GitHub or GitLab does not return the profile during sign-in
- **THEN** the user is returned to the sign-in page, which says that sign-in did not complete

#### Scenario: The new email belongs to another user

- **WHEN** a user changes their GitLab email to the email of another Depsie user and signs in with GitLab
- **THEN** they are returned to the sign-in page, neither account changes, and no log line holds their email, name, login or user id

### Requirement: Only the profile is stored, not the GitHub token

After sign-in the server SHALL store the user's name, login, avatar URL and verified primary email
from GitHub or GitLab, and SHALL NOT store the access, refresh or ID token of either, nor the IP
address or browser (User-Agent) of a session. Anything else the provider returns, such as GitLab
group names, SHALL NOT be stored.

#### Scenario: First sign-in

- **WHEN** a user signs in for the first time
- **THEN** a user row exists with name, login, avatar and email, and the account row has no token

#### Scenario: Later sign-in

- **WHEN** the same user signs in again
- **THEN** the account row still has no token

#### Scenario: Session details

- **WHEN** a user signs in from an IP address with a browser
- **THEN** the session row stores neither the IP address nor the User-Agent

#### Scenario: GitLab tokens and groups

- **WHEN** a user signs in with GitLab, which returns access, refresh and ID tokens and group names
- **THEN** no row holds any of them

### Requirement: The sign-in page explains what is read

The sign-in page SHALL state that Depsie reads the name, avatar and email, has no access to
repositories, that access can be revoked in the settings of the provider (GitHub, or GitLab when its
button is shown), and SHALL link to the privacy note. Anonymous use SHALL stay available from it.

#### Scenario: Opening the sign-in page

- **WHEN** a visitor opens the sign-in page
- **THEN** it shows the GitHub button, what is read, the revoke note, the privacy link and a way back to the anonymous form

#### Scenario: GitLab sign-in is on

- **WHEN** `gitlab` is on and a visitor opens the sign-in page
- **THEN** it also shows a "Sign in with GitLab" button, and the text covers both GitHub and GitLab

#### Scenario: GitLab sign-in is off

- **WHEN** `gitlab` is off and a visitor opens the sign-in page
- **THEN** the page does not mention GitLab

### Requirement: The session is a secure cookie

The session SHALL be kept in an httpOnly, SameSite=Lax cookie, marked secure on HTTPS. Besides a
short-lived state cookie while a sign-in is under way (which protects it against forgery), it
SHALL be the only cookie Depsie sets.

#### Scenario: Signed in on the live URL

- **WHEN** a user signs in on the HTTPS live URL
- **THEN** the session cookie is httpOnly, secure and SameSite=Lax

### Requirement: The current user endpoint

`GET /api/me` SHALL return the signed-in user's id, name, login, avatar, email and the providers
whose login the account has, or 200 with `null` without a valid session (not 401, which browsers log
as a console error on every visit). The login SHALL be the GitHub login when the account has one,
otherwise the GitLab login.

#### Scenario: Signed in

- **WHEN** a signed-in user calls `GET /api/me`
- **THEN** the response is 200 with their profile

#### Scenario: Not signed in

- **WHEN** a request without a session calls `GET /api/me`
- **THEN** the response is 200 with `null`

#### Scenario: GitLab user

- **WHEN** a user who has only signed in with GitLab calls `GET /api/me`
- **THEN** the response has their GitLab login and `"providers": ["gitlab"]`

#### Scenario: Both providers

- **WHEN** a user who has signed in with both calls `GET /api/me`
- **THEN** the response has their GitHub login and `"providers": ["github", "gitlab"]`

### Requirement: Users sign out

A signed-in user SHALL be able to sign out, which ends the session on the server.

#### Scenario: Sign out

- **WHEN** a user signs out
- **THEN** their session no longer works and `GET /api/me` returns `null`

### Requirement: User data is owned by the session's user

Every table holding a user's data SHALL have a `user_id`. Every read and write of such data SHALL
take the user from the session, or for the MCP endpoint from the user of a valid API key, never
from the request body, query or path, so one user can never reach another user's data.

#### Scenario: Another user's data

- **WHEN** user A asks for data that belongs to user B, using B's id in the request
- **THEN** the server answers as if the data does not exist (404), and returns none of B's data

#### Scenario: Through MCP

- **WHEN** user A calls `getReport` through MCP with their own key and the id of user B's report
- **THEN** the call fails as not found and returns none of B's data

### Requirement: The account page is for signed-in users only

`/account` SHALL be shown only to a signed-in user. Anyone else SHALL be redirected: to `/signin`
while sign-in exists, otherwise to `/`.

#### Scenario: Not signed in

- **WHEN** a visitor who is not signed in opens `/account` while sign-in exists
- **THEN** they are redirected to `/signin`

#### Scenario: Sign-in does not exist

- **WHEN** `accounts` is off and a visitor opens `/account`
- **THEN** they are redirected to `/`

### Requirement: Users delete their account

A signed-in user SHALL be able to delete their account. Deletion SHALL remove the user, their
GitHub and GitLab account links, their sessions and every row that holds their data, including their
AI usage rows.

#### Scenario: Delete account

- **WHEN** a user deletes their account
- **THEN** no row in any table refers to them, and their session no longer works

#### Scenario: GitLab user deletes their account

- **WHEN** a user with no GitHub login types their GitLab login to confirm and deletes their account
- **THEN** no row in any table refers to them, and their session no longer works

### Requirement: Anonymous use is unchanged

Everything an anonymous visitor can do today SHALL keep working without an account.

#### Scenario: Report without an account

- **WHEN** a visitor who is not signed in submits the form
- **THEN** they get a report as before
