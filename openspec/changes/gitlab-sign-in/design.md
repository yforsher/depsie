# Design

## Context

`server/src/auth.ts` configures Better Auth (1.7.25) with one provider, GitHub, its own
`getUserInfo`, and hooks that clear tokens, IP address and User-Agent for any provider.
`githubLogin` on the user decides the login-list flags, is returned as `Me.login`, and is asserted
non-null in `app.ts` and `apiKeys.ts`. `/signin` is public while `accounts` is on. Better Auth has a
built-in `gitlab` provider (default scope `read_user`, endpoint `/api/v4/user`). Requirements are in
`specs/`.

## Goals / Non-Goals

**Goals:**

- GitLab sign-in through Better Auth's provider, with the same data kept as for GitHub.
- A GitLab login can never turn on something meant for a GitHub login.

**Non-Goals:**

- No general provider abstraction: two providers, written out.
- No screen to link or unlink providers.

## Decisions

### OpenID Connect scopes instead of `read_user`

`disableDefaultScope: true` with `openid profile email`, and a `getUserInfo` that calls
`https://gitlab.com/oauth/userinfo`. GitLab documents `sub`, `name`, `nickname` (the username),
`picture`, `email` and `email_verified` there. `read_user` opens the user API, which is more than
Depsie needs, and the default lookup relies on an `email_verified` field that Better Auth's own type
marks optional. Only those six claims are read; the group names GitLab also returns are dropped.

`data.id` is set to `sub`, because Better Auth's provider takes the account id from `profile.id`. The
username can change, so it is never the identity. The lookup returns `null`, as GitHub's does, for a
missing or unverified email or an unlisted login, which happens before a user is created.

### A separate `gitlab_login` column

Nullable text on `user`, set only by GitLab sign-in, as an additional field like `githubLogin`.
`/update-user` is already disabled, so it cannot be edited. Alternative: one `login` column with a
`provider`. Rejected: every flag check would have to look at both, and a mistake would give a
GitLab user another person's access. With two columns the existing checks, which read only
`githubLogin`, stay correct unchanged.

### Linking is Better Auth's default

An equal email links only when the new provider's email and the existing user's are both verified.
Both lookups already refuse unverified emails. `trustedProviders` stays unset, since it skips that
check. `overrideUserInfoOnSignIn` is on for GitLab too, which also writes `gitlabLogin` on the first
linked sign-in; each lookup returns only its own login, so the other column is kept.

### The flag

`gitlab` joins `features` and the list flags. `readFlags()` returns `gitlab: false` unless `accounts`
is `true`, so one place holds the dependency. `enabledFor()` lists `gitlab` only when it is `true`:
its list holds GitLab logins and must not be compared with the GitHub login passed in. The provider
is passed to Better Auth only when the flag is not off, so starting it otherwise fails as an unknown
provider.

`FeaturesResponse` gains `gitlabSignIn?: true`, present only when possible, beside `signIn`. Being
optional, it leaves the response unchanged while the flag is off.

### `Me.providers`

`('github' | 'gitlab')[]`, derived from which login columns are set. This replaces the single
`provider` of the reviewed plan: for a linked account one provider would be wrong half the time. The
account page says "Signed in with GitHub", "Signed in with GitLab" or "Signed in with GitHub or
GitLab", and the delete dialog asks for `Me.login`, naming the provider it belongs to.

### The sign-in page

One `signIn(provider)` for both buttons. The GitLab button sends
`errorCallbackURL: '/signin?provider=gitlab'`, so after a refusal the page names GitLab and still
shows the button while the flag is a list. Better Auth adds its own `error` to that URL.

### A user with no GitHub login in API keys and MCP

`userForKey()` returns `login: string | null` without the assertion, and MCP passes it on as
`undefined`, which `isOn()` already treats as not listed. The watch job does this already.

### An unexpected error during sign-in

Found in review: Better Auth answered an unexpected error in the callback (an email that belongs to
another user, a provider that does not answer) with an empty 500 page, and logged the whole error,
which for a database error holds the email, name, login and user id. `onAPIError.throw` hands such
errors to Express instead, for both providers. A handler on `/api/auth/callback` logs only the
error's name and redirects to `/signin` with an `error`. Refusals and other 4xx answers do not change.

## Risks / Trade-offs

- [GitLab's docs say both "primary" and "public" email for the `email` claim, so a private email
  might be missing] → Checked on 2026-12-17 with a real local sign-in by the user, whose public email
  is set to "Do not show on profile": the primary email came back and was marked verified, and the
  same email on GitHub then reached the same account and its report. `read_user` is not needed. The
  authorize URL asked for `openid profile email` only; the text of the consent screen was not noted,
  so it is read again in the live check.
- [One account per email: whoever controls the verified email on GitLab reaches the GitHub user's
  reports] → Accepted by the user on 2026-12-17; both emails must be verified.
- [Each sign-in writes the email, name and avatar of the provider used, so a linked account changes
  when its two profiles differ. When the new email already belongs to another Depsie user, every
  sign-in with that provider fails until it is changed back] → Accepted: no data is lost, the same
  holds for GitHub, and the user comes back to the sign-in page (An unexpected error during sign-in).
- [Turning `gitlab` off leaves existing GitLab sessions working until they expire] → Accepted: it
  closes sign-in, not accounts.

## Migration Plan

1. Merge with `FEATURE_GITLAB` unset. The migration only adds a nullable column, so the previous
   revision keeps working, and nothing changes for users.
2. Add the production secrets, set `FEATURE_GITLAB` to the user's GitLab login, and check it live.
3. Turning it on for everyone is the user's decision, recorded in `docs/plan-platform.md`.

Rollback: set `FEATURE_GITLAB` to `off`. The column can stay.
