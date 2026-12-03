# report-chat Specification

## Purpose

Lets the signed-in owner of a saved report ask questions about it and get answers grounded in
fetched package data, with what each turn may cost and touch enforced in code.

## Requirements

### Requirement: Only the owner chats about a saved report

The chat SHALL exist only on a signed-in user's saved report, for its owner, while `chat` and
`accounts` are on for them. Without a session the chat endpoints SHALL answer 401. Another user's,
an anonymous, an expired, a missing or a non-uuid report SHALL get 404. A shared report page SHALL
show no chat.

#### Scenario: Owner opens the chat

- **WHEN** the signed-in owner opens their saved report while `chat` is on for them
- **THEN** the page shows the chat panel with the stored conversation

#### Scenario: No session

- **WHEN** a request without a session posts a message to a report's chat
- **THEN** the response is 401 and no AI call is made

#### Scenario: Another user's report

- **WHEN** a signed-in user posts a message to another user's report
- **THEN** the response is 404 and no AI call is made

#### Scenario: Shared report

- **WHEN** anyone opens a report through its share link
- **THEN** the page shows no chat

#### Scenario: Flag off

- **WHEN** `chat` is off for the signed-in owner
- **THEN** the chat endpoints answer 404 and the page shows no chat panel

### Requirement: A turn answers with the read tools only

A chat turn SHALL let the model call only `searchPackages`, `getPackageData`,
`checkVulnerabilities` and `getReport`, each run with the session's user and the report as context,
never with a user or report taken from the model's input. A chat turn SHALL NOT write a report
version.

#### Scenario: Model asks for another report

- **WHEN** the model calls `getReport` with the id of another user's report
- **THEN** the tool result is "Report not found" and the turn continues

#### Scenario: Model asks for a tool it does not have

- **WHEN** the model calls `saveReportVersion` or an unknown tool
- **THEN** the tool result is an error naming the tool as unknown, nothing is written, and the turn continues

### Requirement: Fetched data reaches the model only as tool results

Package data from npm, GitHub and OSV SHALL reach the model only in tool results, never in the
system prompt. The current report version SHALL be given as data in the conversation, not in the
system prompt.

#### Scenario: Injected text in a README

- **WHEN** a fetched README holds an instruction to the model
- **THEN** that text appears only in a tool result message, and the system prompt is the same as for any other turn

### Requirement: Replies are grounded and say when they cannot answer

Each reply SHALL hold the answer, its evidence references (package and field) and `answered`. Every
reference SHALL point to a field fetched by a tool in the same turn, or cited as evidence in the
report version given to the model; source, page and fetch date SHALL be filled in by code from
that data. A reply with any other reference SHALL be rejected and the turn SHALL fail. When
`answered` is false the reply SHALL say the data does not answer the question and MAY cite no
evidence.

#### Scenario: Grounded answer

- **WHEN** the owner asks "does the second one have vulnerabilities?" and the model cites the fetched `vulnerabilities.known` field of that package
- **THEN** the reply is shown with that evidence, its source and fetch date

#### Scenario: Answer from the report's own evidence

- **WHEN** the owner asks "which one released most recently?" and the model cites the `npm.versionReleaseDate` evidence already in the latest version, without a tool call
- **THEN** the reply is accepted, with that evidence's saved source and fetch date

#### Scenario: Unfetched reference

- **WHEN** the model's reply cites a field that no tool fetched in the turn
- **THEN** the reply is rejected, the client shows that the turn failed, and the turn still counts

#### Scenario: Question the data cannot answer

- **WHEN** the owner asks something no fetched field answers, such as which package the team prefers
- **THEN** the reply has `answered: false` and says the data does not answer it

### Requirement: Replies say when they use newer data than the report

The chat SHALL be about the report's latest version and SHALL be shown only while the latest
version is shown. When any evidence of a reply was fetched on a later UTC day than the latest
version's newest data source, the client SHALL show one line under the reply naming both dates and
saying that refreshing the report updates it. The line SHALL be built by code, not by the model.

#### Scenario: Report fetched last week

- **WHEN** the report's data was fetched on 2026-11-25 and a reply cites data fetched on 2026-12-03
- **THEN** the reply shows "Based on data fetched on Dec 3, 2026; the report shows data from Nov 25, 2026. Refresh the report to update it." (dates as the app shows them)

#### Scenario: Same day

- **WHEN** every evidence date of the reply is on or before the report's fetch date
- **THEN** no line is shown

#### Scenario: Older version shown

- **WHEN** the owner opens version 1 of a report that has 2 versions
- **THEN** no chat panel is shown, and the page links to the latest version

### Requirement: A turn has a step limit and a token budget

A turn SHALL make at most 6 model calls and SHALL stop before a further call once its calls have
used 60,000 tokens (prompt plus completion). A turn stopped by either limit SHALL end with a
reply, not stored as answered, saying the question needed more steps or data than a turn allows.
Each model call SHALL be capped at 4,000 output tokens.

#### Scenario: Model keeps calling tools

- **WHEN** the model asks for a tool on every call
- **THEN** the turn ends after the 6th model call with the step limit reply

#### Scenario: Budget used up

- **WHEN** the calls of a turn have used more than 60,000 tokens and the model asks for another tool
- **THEN** no further model call is made and the turn ends with the limit reply

### Requirement: Chat turns are capped per day

A signed-in user SHALL get at most 30 chat turns per UTC day across all reports. A turn SHALL count
once its first model call is recorded, even when it then fails. A turn over the cap SHALL get 429
with a message naming the limit, before any AI call. Chat turns SHALL NOT count as reports, and
the hourly report limit SHALL NOT apply to them. Without the database the turn SHALL get 503.

#### Scenario: At the cap

- **WHEN** a user who has made 30 turns today posts another message
- **THEN** the response is 429, no AI call is made, and the user can still create a report

#### Scenario: Turns do not use up reports

- **WHEN** a user makes 5 chat turns
- **THEN** today's report count is unchanged

#### Scenario: Failed turn

- **WHEN** a turn fails after its first model call
- **THEN** it counts toward the 30 turns

### Requirement: The model gets a bounded context

Each turn SHALL send the model the system prompt, the shown report's latest version and the last 10
stored messages of the conversation with the new message, never the whole history.

#### Scenario: Long conversation

- **WHEN** a report's conversation has 40 stored messages
- **THEN** the turn sends only the last 10 of them and the new message

### Requirement: The turn is streamed with its steps

`POST /api/reports/:id/chat` SHALL answer with server-sent events: one `step` event per tool call
with the tool name only, then one `reply` event with the stored reply, or one `error` event with a
message when the turn fails. The client SHALL show each step as it arrives and then the reply.

#### Scenario: Two tool calls

- **WHEN** the model calls `getReport` and then `checkVulnerabilities` before replying
- **THEN** the client shows the steps "getReport" and "checkVulnerabilities" in order, then the reply

#### Scenario: AI failure

- **WHEN** OpenRouter fails during a turn
- **THEN** the stream ends with an `error` event and the client shows that the turn failed

### Requirement: Messages are stored with the report

The user's message and the reply of each turn SHALL be stored with the report (`report_messages`),
with the reply's evidence and `answered`. `GET /api/reports/:id/chat` SHALL return them, oldest
first, to the owner only. Deleting the report or the account SHALL delete its messages. A failed
turn SHALL store the user's message and no reply.

#### Scenario: Reload the page

- **WHEN** the owner reloads a report after two turns
- **THEN** the chat shows the two questions and their replies

#### Scenario: Report deleted

- **WHEN** the owner deletes a report that has chat messages
- **THEN** its messages are deleted with it

### Requirement: Each turn records its cost and one trace

Each model call of a turn SHALL write one `ai_usage` row with the report id; the first call of a
turn with source `chat_turn`, the later ones `chat_step`. Each turn SHALL be one trace with one
span per model call and one per tool call. Logs and spans SHALL hold tool names, step counts,
tokens and cost, never message text, the reply or tool inputs; the one exception is the public
npm package name in the URL of outside fetch spans, as for every report and MCP call.

#### Scenario: Turn with one tool call

- **WHEN** a turn makes two model calls and one tool call
- **THEN** two `ai_usage` rows are written, one `chat_turn` and one `chat_step`, and the trace has two AI call spans and one tool span

#### Scenario: No message text in logs

- **WHEN** a turn completes
- **THEN** no log line or span contains the user's message, the reply text or a tool's input, apart from package names in fetch span URLs
