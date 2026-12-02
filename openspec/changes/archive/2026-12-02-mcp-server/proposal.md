# Proposal

## Why

Developers pick packages while working in their editor, and use case 5 in `docs/product.md` is
"Get a report from the editor (MCP)". The tool layer (agents plan, Part 2) now exposes the server
functions as tools; this change (agents plan, Part 3) puts them behind a remote MCP endpoint, so an
agent such as Claude Code can search packages, read data and the user's reports, and create
reports under the user's account and limits.

## What Changes

- A remote MCP endpoint (Streamable HTTP, official MCP TypeScript SDK) at `/api/mcp` on the same
  server, exposing `searchPackages`, `getPackageData`, `checkVulnerabilities`, `listReports`,
  `getReport` and `createReport`. It never exposes `saveReportVersion`, so an outside model never
  writes a version.
- A new read-only tool `listReports` in the tool layer (the context user's unexpired reports), so
  an outside agent can find a report to read ("show my last report"). Decided by the user on
  2026-12-01.
- `createReport` lives in the MCP layer, not in the tool layer (decided 2026-12-01): it runs the
  existing pipeline with the need, framework and dependencies given, saves the report to the user
  (version 1, source `pipeline`) and returns it with its id and page link.
- Personal API keys: a signed-in user creates, lists and revokes keys on the account page. A key is
  shown once, stored only as a hash (`api_keys` table), and sent as `Authorization: Bearer`. Every
  MCP call runs as the key's user.
- Limits: `createReport` counts as one report and shares the hourly limit and daily cap of the
  form and refresh. The other tools make no AI call; they share a per-user limit of 60 calls per
  hour, kept in memory, so the endpoint is not a free npm and OSV proxy.
- Usage: reports made through MCP appear on the usage page as reports, as their AI calls write
  `ai_usage` rows. Non-AI tool calls are not stored or shown (user's decision, 2026-12-01); the
  usage page does not change.
- The package.json dependency filter (scope allowlist, non-registry ranges) moves from `client/`
  to `shared/`, and the server applies it to `createReport`'s dependencies, since MCP input never
  passes through the browser. The client keeps using it unchanged.
- The `mcp` feature flag, off in production, accepting a list of GitHub logins like `accounts`.
  While it is off for a user, the endpoint and the key routes answer 404 and the key panel is
  hidden.
- MCP in the app (decided by the user on 2026-12-02), while `mcp` is on for the visitor: a visitor
  who is not signed in is invited to sign in on the home page (before and after a report) and the
  sign-in page lists what an account gives, Claude Code included; a signed-in user with no key is
  invited to set it up (home page and reports page), and the API keys panel gives numbered steps
  and, after a key is created, the ready `claude mcp add` command with a copy button; a user with a
  key sees example requests instead of invitations. Having a key counts as using MCP; when a key
  was last used is not tracked (deferred).
- A setup guide (`docs/mcp.md`): connect Claude Code in a repo with a key, what is sent, and that
  tool results contain package descriptions written by third parties.
- Logs and traces record the tool name and outcome, never the tool input.

## Capabilities

### New Capabilities

- `mcp-server`: the MCP endpoint, its tools, `createReport`, the API key authentication, the
  per-user tool call limit and the server-side dependency filter for MCP input.
- `api-keys`: personal API keys created, listed and revoked by signed-in users, stored hashed and
  deleted with the account.

### Modified Capabilities

- `agent-tools`: the tool set gains `listReports`.
- `feature-flags`: the known flags gain `mcp`, which also accepts a list of GitHub logins.
- `accounts`: a user's data is reached through the session or, for MCP, through the user of a valid
  API key; never through an id in the request.

## Impact

- Server: new `src/mcp.ts` (endpoint, tool registration, `createReport`), `src/apiKeys.ts`, key
  routes in `src/app.ts`, `listReports` in `src/tools.ts`, a shared limiter store for the hourly
  report limit, a function form of the daily cap check in `src/limits.ts`.
- Database: new table `api_keys` (migration), cascading from `user`.
- Shared: `filterDependencies()` and the scope allowlist move into `shared/` (which gains the
  `semver` dependency); the client imports them from there.
- Client: an API keys panel on the account page behind `mcp`, with setup steps and the ready
  command; the MCP invitations and tips on the home, reports and sign-in pages; `mcp` in the flag
  list; privacy note sentence on keys.
- Dependencies: the official MCP TypeScript SDK packages for servers on Express.
- Docs: `docs/mcp.md`, `server/AGENTS.md`, `client/AGENTS.md`, `docs/plan-agents.md` (the decision
  and, after archiving, the checked substeps).
- Not in this change: OAuth sign-in for MCP (Part 8); turning the flag on for everyone (the user's
  decision after the manual check).
