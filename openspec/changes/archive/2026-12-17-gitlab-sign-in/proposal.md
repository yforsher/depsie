# Proposal

## Why

Depsie can only be used with an account by developers who have a GitHub account. Part 10 of
`docs/plan-platform.md` adds sign-in with GitLab.com next to it, under the same rules: ask for as
little as possible, store no tokens, and keep anonymous use as it is.

## What Changes

- Sign in with GitLab.com through the existing sign-in routes, requesting only the OpenID Connect
  scopes `openid`, `profile` and `email`. A missing or unverified email is refused.
- A nullable `gitlab_login` on the user. GitLab tokens, the IP address and the browser are not
  stored, as for GitHub.
- One Depsie user for both providers when the verified email is the same (decided 2026-12-17), so
  reports, API keys and limits are shared.
- A new `gitlab` flag: off, on, or a comma-separated list of GitLab logins. It works only while
  `accounts` is `on`. GitLab logins never match a list of GitHub logins, nor the other way round.
- While `gitlab` is a list, no GitLab button is shown except at `/signin?provider=gitlab`, so it can
  be tried on the live URL (decided 2026-12-17).
- `GET /api/me` also returns the providers of the account; `GET /api/features` also says when GitLab
  sign-in is possible.
- The sign-in page, account page, delete dialog, MCP guide and privacy note name the right provider.
- `pnpm users` shows the GitLab login.

Out of scope: self-hosted GitLab, linking or unlinking a provider from the account page, and
fetching package data from GitLab repositories.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `accounts`: sign-in with GitLab, what is stored for it, one user per verified email, and the
  sign-in page, current user endpoint and account deletion for a GitLab user.
- `feature-flags`: adds the `gitlab` flag with its list of GitLab logins and its dependence on
  `accounts`.

## Impact

- Server: `auth.ts` (GitLab provider), `features.ts` (flag), `app.ts` (`/api/me`, `/api/features`),
  `apiKeys.ts` and `mcp.ts` (a user with no GitHub login), `listUsers.ts`, `db/schema.ts` and one
  additive migration.
- Shared: the `gitlab` flag, `Me.providers`, `FeaturesResponse.gitlabSignIn`.
- Client: `router.tsx`, `SignInPage`, `AccountPage`, `McpGuidePage`, `PrivacyNote`, a GitLab mark.
- Hosting: two GitLab OAuth apps; `GITLAB_CLIENT_ID` and `GITLAB_CLIENT_SECRET` in `.env` and Secret
  Manager.
- Docs: `AGENTS.md`, `server/AGENTS.md`, `client/AGENTS.md`, `docs/product.md`, `docs/hosting.md`,
  `.env.example`.
- No new dependency. No change to GitHub sign-in, the anonymous flow or the watch job.
