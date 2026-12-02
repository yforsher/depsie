# Design

## Context

See proposal.md for why. The tool layer (`server/src/tools.ts`) already has the five tools,
`runTool(name, input, context)` with input validation first, and a `ToolContext` set by the
server. It has no limits, flags or routes: each caller adds its own. The form's limits live in
`app.ts` (`reportLimiter`, an `express-rate-limit` instance keyed by user id) and `limits.ts`
(`checkDailyCap`, Express middleware over `ai_usage`). `usageUser` and `setUsageReport()` put the
user and report id in AsyncLocalStorage so `chatJson()` records `ai_usage` rows. The package.json
filter is in `client/src/packageJson.ts` with `allowlist.json`; the server never filters.

The current MCP TypeScript SDK (v2) is split into packages: `@modelcontextprotocol/server`
(`McpServer`, `createMcpHandler`, `requireBearerAuth`), `@modelcontextprotocol/node`
(`toNodeHandler`) and `@modelcontextprotocol/express`. `createMcpHandler(factory)` builds a fresh
`McpServer` per request (stateless Streamable HTTP) and passes the verified `AuthInfo` to the
factory. A tool handler that throws becomes an `isError: true` result with the error's message.

## Goals / Non-Goals

**Goals:**

- One endpoint, stateless, on the existing Express app and Cloud Run instance.
- Every MCP call goes through `runTool()`, so validation and ownership stay in one place.
- Limits and flags checked in code before any outside call or AI call.

**Non-Goals:**

- OAuth and protected resource metadata (Part 8). Only API keys now.
- Sessions, resumable streams, server-to-client notifications or prompts/resources.
- A server-side filter for `POST /api/report`: its input comes from the browser, which filters.
- Storing or showing non-AI tool calls (user's decision, 2026-12-01).

## Decisions

### Endpoint: `/api/mcp`, stateless, mounted in `createApp()`

Under `/api/` so the SPA fallback never answers it and an off flag gives the same 404 as any
unknown API path. Registered only when `flags.mcp` is not off. Stateless (a fresh `McpServer`
per request, `createMcpHandler`) because one Cloud Run instance with no session store is enough
and every call carries its key. Its own `express.json()` on the route, passed to `toNodeHandler`
as the parsed body. `createMcpExpressApp` is not used: the app already exists; its DNS rebinding
protection matters for local servers without auth, and every call here needs a bearer key.

Alternative: a separate Express app or port. Rejected: Cloud Run serves one port, and the limits
and flags already live in `createApp()`.

### Authentication: `requireBearerAuth` with a key verifier

`src/apiKeys.ts` has `createApiKey(userId, name)` (`depsie_` + 32 random bytes base64url, stores
the SHA-256 hex hash), `listApiKeys(userId)`, `revokeApiKey(id, userId)` (delete the row) and
`userForKey(key)` (hash, join `user`, return `{ id, githubLogin }` or undefined). The SDK's
`requireBearerAuth` takes a verifier whose `verifyAccessToken` calls `userForKey` and throws the
SDK's invalid token error when nothing matches, so the 401 and its `WWW-Authenticate` header come
from the SDK. `AuthInfo.extra` carries the user id and login. After it, a small middleware answers
404 unless `isOn(flags.mcp, login) && isOn(flags.accounts, login)`.

SHA-256 without salt is enough: keys are 256 random bits, so a hash cannot be reversed by
guessing, and a fast hash allows a lookup by an indexed `hash` column. Revoking deletes the row
(nothing else references it), which also makes "revoked" and "never issued" the same 401.

Alternative: Better Auth's API key plugin. Rejected for now: it adds its own table shape, rate
limiting and metadata we do not need, and Part 8 replaces keys for OAuth clients anyway.

Table `api_keys`: `id uuid pk`, `user_id text not null references user on delete cascade`,
`name text not null`, `hash text not null unique`, `created_at timestamptz default now()`, index
on `user_id`. One migration, add-only.

### Key routes on the existing session

`GET /api/keys`, `POST /api/keys` (`{ name }`, returns `{ id, name, createdAt, key }` once) and
`DELETE /api/keys/:id`, each with `withUser` and a `requireMcp` guard like `requireAccounts`
(next('route') when the flag is not on for the login). 401 without a session, 404 for another
user's or a non-uuid id.

### Tool registration from the tool layer

`src/mcp.ts` builds the factory: for each exposed tool name it calls
`server.registerTool(name, { description, inputSchema: tool.input }, handler)`, reusing the Zod
schemas from `tools.ts`, and the handler calls `runTool(name, input, context)` with
`{ userId, reportId: null, versionSource: 'agent' }` (no tool exposed here writes a version, so
the source is never used). The exposed list is written out (`EXPOSED`), not derived by excluding
`saveReportVersion`, so a future writing tool is not exposed by accident. Results are returned as
one text content with `JSON.stringify(result)`, the form every client reads; no `outputSchema`,
since the result types are TypeScript types, not Zod schemas.

Errors: the handler catches and rethrows as a plain `Error` with a safe message: `ToolError`,
`AiError`, `NpmError` and the limit errors keep their message (they never contain the need), and
anything else becomes "Something went wrong. Please try again later." with only the error's name
logged, as `unexpectedErrorHandler` does. `AiError`'s rejected model output is logged as on the
form.

### `listReports` in the tool layer

A tool with `z.strictObject({})` input over the existing `listReports(userId)` in `reports.ts`.
The chat (Part 4) can use it too; it reads only the context user's reports.

### `createReport` in the MCP layer

Input: `reportRequestSchema` from `shared/` (need, framework, dependencies). Steps, in order:

1. Filter dependencies with the shared `filterDependencies()` (default allowlist only; MCP has no
   "extra scopes" field), keep the skipped list for the result.
2. Hourly report limit: the same counter as the form. `reportLimiter` gets an explicit
   `MemoryStore` created in `createApp()`, and `createReport` calls `store.increment(userId)` and
   refuses when the count is over `REPORTS_PER_HOUR` (the key is the user id, as the form's key
   generator uses for signed-in users).
3. Daily cap: `checkDailyCap` is split into `dailyCapReached(userId)` (throws on database error)
   and the existing middleware that calls it, so the MCP layer and the form share one rule.
4. Inside `usageUser`'s AsyncLocalStorage with the user (a function form `withUsageUser(userId,
fn)` next to the middleware), `setUsageReport(id)`, `generateReport()`, `saveReport(id, userId,
input, report)`, then the trace attribute and `report saved` log line as on the form.
5. Return `{ id, url: <BETTER_AUTH_URL>/reports/<id>, notSent, report }`.

No `events` row: per-user numbers come from the account tables, as for refresh.

Alternative: a tool in `tools.ts`. Rejected on 2026-12-01: saving and limits live in the MCP
layer.

### Per-user limit for the other tools

One `MemoryStore` (from `express-rate-limit`, already a dependency) with a one hour window, keyed
by user id: each non-report call increments it first and refuses at more than 60
(`MCP_TOOL_CALLS_PER_HOUR` in `limits.ts`) before `runTool()`. In memory only, like the other
hourly limits; a restart resets it, which is accepted.

### Dependency filter in `shared/`

Move `filterDependencies()`, `isRegistryRange()` and the skip types into `shared/src/index.ts`, and
the allowlist into it as `allowedScopes`, a TypeScript array; `shared` gains `semver`. Production
runs `shared/src/index.ts` through Node's type stripping, with no build step, so it stays one file
(no relative import), imports no JSON and uses `semver`'s main export. `parsePackageJson()` and
`parseScopes()` stay in the client (browser-only parsing). Client tests move with the function
unchanged.

### Flags

`mcp` joins `features` in `shared/`. `readFlags()` accepts a login list for `accounts` and `mcp`
(a set of list-capable names). `GET /api/features` lists `mcp` for listed users through the
existing `enabledFor()`. The client shows the API keys panel with `useFeature('mcp')`.

### Observability

Each tool call runs in `withSpan('mcp.tool', { 'mcp.tool': name }, fn)` and logs
`mcp tool <name>: ok|<error kind>`. The request span is named by route pattern as today
(`POST /api/mcp`). The `Authorization` header is never logged (nothing logs headers today). Spans
of the pipeline inside `createReport` are the existing ones.

### Client

`AccountPage` gets an `ApiKeysPanel` component (list, create form, one-time key with copy button,
Revoke via the existing `DeleteButton` pattern, link to `docs/mcp.md` on GitHub). `api.ts` gains
`fetchApiKeys()`, `createApiKey()`, `revokeApiKey()`. The privacy note gains one sentence: API
keys are stored only as a hash and deleted with the account.

MCP in the app (added 2026-12-02): one hook, `useMcpStage()`, returns `null` while `mcp` is off or
unknown, else `'visitor'` (not signed in, sign-in exists), `'setup'` (signed in, no key) or
`'using'` (signed in, at least one key). It reads the keys with the panel's query key
(`['api-keys']`), so creating or revoking a key on the account page updates every place at once.
One small `McpInvite` component renders the line for a stage and a place (`empty`, `report`,
`reports`): the sign-in invitation, the setup invitation or, in the empty column only, the example
requests; it renders nothing where the stage shows nothing. `App.tsx` puts it in the empty result
state and under a finished report, `ReportsPage` at the top. The sign-in page's "With an account"
list is shown only while `mcp` is on, so the sign-in page in production does not change until the
flag is on. The command is built from `window.location.origin`, so it names the site the user is
on (production, a candidate revision or localhost through the Vite proxy). The command and example
requests are one constant each, shared by the panel and `McpInvite`. Whether a key was ever used is
not tracked: a `last_used_at` column written on MCP calls would make `'using'` exact, deferred
until it is needed.

## Risks / Trade-offs

- [A leaked key gives full access to the user's reports and their report quota] → shown once,
  revocable at once, prefix `depsie_` so secret scanners can be taught to find it; scoped to one
  user's own data and limits.
- [Package descriptions in tool results can carry instructions to the outside model] → stated in
  the setup guide; Depsie runs no prompt of its own for these tools, and `createReport` uses the
  pipeline with its existing untrusted data rule.
- [A `createReport` call takes 30 to 90 seconds] → the SDK streams the response; Claude Code's tool
  timeout is longer than that. Checked in the manual check.
- [In-memory limits reset on restart or a second instance] → one Cloud Run instance, as for the
  other hourly limits; the daily cap is in the database and holds.
- [SDK v2 API names may differ from the docs read on 2026-12-01] → check the installed version's
  docs with Context7 before writing `mcp.ts`.

## Migration Plan

1. Add `api_keys` with a generated migration (add-only, safe with the running revision).
2. Deploy with `FEATURE_MCP` unset (off): no route, no panel.
3. Set `FEATURE_MCP=<login>` on Cloud Run, create a key, run the manual check in Claude Code and
   record which tools it called in `docs/plan-agents.md`.
4. Turning `mcp` on for everyone is the user's decision, recorded with its date.

Rollback: unset `FEATURE_MCP`; the table stays and is harmless.
