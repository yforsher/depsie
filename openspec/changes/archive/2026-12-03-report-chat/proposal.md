# Proposal

## Why

A saved report answers the question it was made for, but follow-up questions ("does the second
one have vulnerabilities?", "which one released most recently?") need a new report or a manual
look at npm. Part 4 of `docs/plan-agents.md` adds a read-only chat on a saved report, the first
agent of the plan, built on the tool layer (Part 2) with its cost bounded in code.

## What Changes

- A chat panel on a saved report, for its signed-in owner only. Anonymous and shared reports have
  no chat.
- `POST /api/reports/:id/chat`: a tool-calling loop on the server, directly on the OpenRouter API
  (no agent framework), with the read tools `searchPackages`, `getPackageData`,
  `checkVulnerabilities` and `getReport`. The turn is streamed to the client as server-sent events:
  one event per tool call (shown as a step), then the reply. `GET /api/reports/:id/chat` returns
  the stored conversation.
- Each reply is structured output: the answer, the evidence references for its claims (checked
  against the fields fetched during the turn, like the report's) and `answered: true/false`. A
  question the fetched data cannot answer gets `answered: false` and a reply that says so.
- Each cited fact shows its fetch date. When any is newer than the shown version's data, code adds
  one line saying the answer uses newer data than the report and that a refresh updates it
  (decided 2026-12-03).
- Limits in code: at most 6 model calls per turn; a token budget of 60,000 tokens per turn (prompt
  plus completion of all its calls; decided 2026-12-03), checked before each further call; 30 turns
  per user per UTC day, counted even when a turn fails, and refused with 429 before any AI call.
  The model gets the current version and the last 10 messages, not the whole history. Chat turns
  do not use up reports.
- Messages stored in a new `report_messages` table, deleted with the report and with the account.
  Each AI call of a turn writes its cost to `ai_usage`; each turn is one trace with a span per tool
  call. Logs and traces hold tool names, step counts, tokens and cost, never tool inputs or message
  text.
- The usage page shows today's chat turns against the cap of 30, next to the reports.
- The privacy note and `AGENTS.md` say chat messages are stored with the report and should not
  contain a pasted package.json or anything private.
- Chat evals: about 10 questions over 3 fixed reports, each run 3 times, with the tools answering
  from saved fixtures; scored by code (expected field and package cited, `answered: false` for an
  unanswerable question, injected wording not repeated).
- Behind a new `chat` flag (also a list of logins), off for everyone until Part 5 is done.

## Capabilities

### New Capabilities

- `report-chat`: the chat on a saved report: who can use it, the tool-calling loop and its limits,
  grounded replies, the stream, stored messages and what logs and traces hold.

### Modified Capabilities

- `feature-flags`: adds the `chat` flag, which also accepts a list of logins.
- `usage-limits`: the usage response and page show today's chat turns against the daily cap of 30.
- `saved-reports`: the privacy note says chat messages are stored with the report.
- `evals`: adds the chat answer cases and how they are scored.

## Impact

- Server: new `src/chat.ts` (loop, limits, reply check) and chat routes in `app.ts`; a tool-calling
  call in `src/openrouter.ts`; `report_messages` table and migration; `limits.ts` (turn cap and
  budget constants, turn count); `usage.ts` (`chat` sources, today's turns); `features` list in
  `shared/`; new types in `shared/` (messages, stream events, usage fields).
- Client: chat panel on `SavedReportPage`, a stream reader in `api.ts`, the usage page and the
  privacy note.
- Evals: chat cases in `evals/`, a chat runner and scorer in `server/src/evals/`, fixtures for the
  three reports.
- Docs: `AGENTS.md`, `server/AGENTS.md`, `client/AGENTS.md`, `docs/plan-agents.md` (cost per turn).
- No new dependency. No change to the form flow, MCP or existing endpoints.
