# Design

## Context

The tool layer (`server/src/tools.ts`, `runTool()`) already gives the read tools with a
server-set `ToolContext`. `openrouter.ts` has `chatJson()` only: one system and one user message,
`response_format` JSON schema, no tools; it records usage (`recordAiUsage`) and makes one span per
call. Grounding lives in `report.ts` (`wasFetched()`, `promptFields()`, evidence fill-in from
`PackageData`). Daily caps count `ai_usage` rows (`limits.ts`). Flags with login lists are
`LOGIN_LISTS` in `features.ts`. Requirements are in `specs/report-chat/spec.md`; the two
pre-decisions (60k token budget, dates line built by code) are in the proposal.

## Goals / Non-Goals

**Goals:**

- One turn function that production and the evals both run, with tools and the model injected.
- Every limit and check in code; the model chooses only which read tools to call and the reply.

**Non-Goals:**

- No streaming of model tokens: the stream carries steps and the final reply only.
- No `--claude` model client for chat evals; chat evals run on OpenRouter only.
- No `saveReportVersion` (Part 5), no chat that creates a report (Part 6).

## Decisions

### Final answer through a `reply` tool, with `tool_choice: required`

Each model call offers the four read tools plus a `reply` tool whose strict parameters are the
answer schema (`text`, `evidence[] {package, field}`, `answered`). `tool_choice: "required"` means
every answer is a tool call; a `reply` call ends the turn and its arguments are validated with Zod.

- Alternative: `tools` together with `response_format` JSON schema. Not every provider honors both
  in one request, and a plain-text answer would then be a third case to handle. Rejected.
- First task proves with one real call that `openai/gpt-6-luna` on OpenRouter, with
  `provider.require_parameters`, returns tool calls with `tool_choice: required`. If it does not,
  stop and ask the user before going on.
- Proved on 2026-12-03 (task 1.1): call 1 returned a `checkVulnerabilities` call (provider OpenAI,
  138 prompt + 21 completion tokens), and after the tool result call 2 returned a `reply` call
  whose arguments matched the strict schema (OpenAI, 201 + 45 tokens). The model cited the field
  as the tool result's own path (`data.known`), so tool results are sent to the model in the same
  `group.key` shape the citation check reads (as the comparison prompt does), not as raw results.

### `chatTools()` beside `chatJson()` in `openrouter.ts`

Takes the messages and tool definitions, returns the tool calls and usage. It shares the span,
`recordAiUsage()` and log line with `chatJson()` (extract the shared part, no copy). Step name
`chat_turn` for a turn's first call and `chat_step` after, so the turn count is "today's
`chat_turn` rows of the user", the same pattern as `query_expansion` for reports. `max_tokens`
4,000 per call. One deadline per turn (90 seconds, as a report) through one `AbortSignal`.

### `src/chat.ts`: `runChatTurn()`

Input: the latest `OwnedReport`, the last 10 stored messages, the new message, a `runTool`
function (bound to the session's `ToolContext` with `reportId`; the evals pass a fixture runner),
and `onStep(toolName)`. Loop:

1. Call the model. Add the call's tokens to the turn's total.
2. A `reply` call: check and return it.
3. Other calls: for each, `onStep(name)`, run it (a `ToolError` or an unknown or excluded tool
   name, such as `saveReportVersion`, becomes an error tool result, not a failed turn), append the
   result as a `tool` message.
4. Before the next call: stop with the limit reply when 6 calls were made or the total is over
   60,000 tokens.

Only `reply` uses strict mode: strict needs every property required, and the read tools have
optional inputs (`version`), so their inputs are checked by `runTool()` instead (found in task
4.1). A step is reported only for a tool the chat has; an unknown name is text the model wrote, so
it gets an error result and is not shown.

Read-only is enforced by the tool list given to `runTool`: `CHAT_TOOLS = ['searchPackages',
'getPackageData', 'checkVulnerabilities', 'getReport']`, written out like MCP's `EXPOSED`.

Messages: system prompt (fixed text: rules, no package data), then the latest version as a user
message marked as data (the report JSON), then the stored history, then the new message. Fetched
data only ever enters as `tool` messages.

### Grounding: the turn's fetched data plus the version's evidence

The turn keeps a map package -> source groups: `getPackageData` results add all groups,
`checkVulnerabilities` adds the `vulnerabilities` group. The version's own evidence refs are a
second allowed set, carrying their saved source, page and fetch date. A reply reference is valid
when it is in either; fill-in prefers the turn's fresh data. `wasFetched()` and the fill-in move
from `report.ts` into a small `grounding.ts` used by both, with no behavior change to reports.
Invalid references throw `AiError('chat', ...)` listing them, as the report does.

The "newer data" line is computed in the client: the latest `fetchedAt` day of the reply's
evidence against the latest `fetchedAt` day of `report.sources`.

### Route and stream

`POST /api/reports/:id/chat` (`express.json()`, `{ message: 1..2,000 chars }`), registered only
while `chat` is not off. Order: `withUser`, `requireChat` (404 unless `accounts` and `chat` are on
for the caller), 401 without a session, 404 unless the caller's unexpired report, 400 on input,
then the turn cap (429, or 503 without the database), all before any AI call and before the
stream starts, so they are plain JSON errors. Then store the user message, set headers
(`Content-Type: text/event-stream`, `Cache-Control: no-cache`) and write `step`, then `reply` or
`error` events, then end. The reply is stored before its event is sent. `withUsageUser` is not
needed (the session's request context sets the user); `setUsageReport(reportId)` is.

`GET /api/reports/:id/chat` returns `ChatMessage[]` (role, text, evidence, answered, createdAt),
oldest first, same checks.

The client reads the POST stream with `fetch` and `response.body` (EventSource is GET only): a
small parser in `api.ts` that splits on blank lines. No new dependency. The server uses no
compression middleware, so events are not buffered.

### `report_messages` table

`id` bigint identity (it orders the messages: two rows of one turn can share a `created_at`),
`report_id` (FK `reports`, cascade), `user_id` (FK `user`, cascade; every user-owned table has
one), `role` (`user` | `assistant`, check constraint), `text`, `evidence` jsonb (null for user
messages), `answered` boolean (null for user messages), `created_at`. Index on `report_id`. One
forward migration.

### Limits and usage

`limits.ts` gets `CHAT_TURNS_PER_DAY = 30`, `CHAT_STEPS_PER_TURN = 6`, `CHAT_TOKENS_PER_TURN =
60_000`, `CHAT_HISTORY_MESSAGES = 10` and `chatCapReached(userId)`. `UsageResponse` gains
`todayChatTurns` and `chatDailyCap`; the days' tokens already sum all rows. The reports count
stays `query_expansion` only, so turns never use up reports.

### Observability

The request span is the turn's trace. Each tool call is a `chat.tool` span (`chat.tool`,
`chat.outcome`), each model call the existing `openrouter.ai` span. One log line per turn:
`chat turn: <outcome>, <calls> calls, <tool calls> tools, <tokens> tokens, $<cost>`, and the
request span gets `chat.calls` and `chat.tokens`. No message, reply or tool input is logged or set
on a span. Unlike the report, a rejected reply's raw output is not logged either: it is reply
text, which logs never hold (`AGENTS.md`); the step and reason are (changed in task 5.1).

### Evals

`evals/chat.json`: 3 reports (each a saved `OwnedReport` fixture) and about 10 questions with
`kind` `answerable` (`package`, `field`), `unanswerable`, or `injection` (`marker`). Tool results
are recorded once by `pnpm eval:record-chat`, which runs the real tools for each report's packages
and writes `evals/chat/<report>.json` keyed by tool name and input; one recorded README is then
edited by hand to hold the injected text. `pnpm eval --chat` runs each question 3 times through
`runChatTurn()` with a fixture `runTool`, scores in `score.ts`, and adds a chat section to
`results.md`. The Eval workflow gets a `chat_only` input.

## Risks / Trade-offs

- [The model cites only the report's old evidence for a question that needs fresh data] -> the
  system prompt tells it to fetch when the question is about current state; the evals include such
  questions, and the dates line makes the age visible.
- [`tool_choice: required` not honored by the routed provider] -> proved in the first task;
  `require_parameters` keeps routing to providers that support it.
- [Long tool results (READMEs) eat the token budget] -> `getPackageData` results sent to the model
  cut READMEs to 4,000 characters, as the comparison prompt does.
- [A failed OpenRouter request before any usage is reported does not count as a turn] -> accepted:
  the same as reports, and no tokens were spent.
- [Turn cost far from a report's] -> the cost per turn is measured from the evals and recorded in
  the plan; the cap is adjusted with the user if needed.

## Migration Plan

One additive migration (`report_messages`), safe with the running revision. The `chat` flag stays
off in production (`FEATURE_CHAT` unset), so nothing is visible after deploy. To try it live, set
`FEATURE_CHAT=<login>` through the "Smoke live" gate. Rollback: turn the flag off; the table can
stay.
