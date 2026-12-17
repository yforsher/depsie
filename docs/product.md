# Product requirements

## Who uses Depsie

A JavaScript or TypeScript developer choosing an npm package for a need in their project.

- Anonymous: no account. Fills in the form, gets a report, can create a share link, and leaves.
- Signed in (GitHub or GitLab): the same form, plus private saved reports, history, refresh, share links,
  chat, a watch on saved reports and MCP.

## Use cases

1. Pick a package for a need, with no account. This is the MVP and stays the default without an
   account.
2. Share a decision with a teammate or reviewer.
3. Come back to a past decision and check it is still valid.
4. Refine a report in a conversation.
5. Get a report from the editor (MCP).
6. Hear about a problem in a saved report without asking (watch).

## Decisions

- Every report is saved, and deleted after a retention period. The periods are constants in one
  place, so they are easy to change:

  | Report                       | Kept for                                                     |
  | ---------------------------- | ------------------------------------------------------------ |
  | Anonymous, without a link    | 10 days from its creation                                    |
  | Anonymous, with a share link | 30 days from its creation                                    |
  | Signed-in user               | 100 days from its latest version (refresh, chat or approval) |

- An anonymous report gets a share link only when the user creates one with a button. The link is
  unique and unguessable, and anyone with it can open the report. The report can be deleted
  earlier from the link. It is read-only: no chat, no refresh, no new versions.
- Reports of signed-in users are private. The user can delete them earlier, and deleting the
  account deletes them. The owner can create a read-only share link and revoke it.
- AI tokens and cost are kept in the database only in `ai_usage`, never in the anonymous
  `events` table. The server's logs and traces, which only the operator can read and Google Cloud
  keeps 30 days, hold report ids, exact times, tokens and cost, so a slow or expensive report can
  be followed stage by stage (user's decision, 2026-11-22); the privacy note says so.
- Only the signed-in owner can chat about a report. Chat messages are deleted with the report and
  with the account.
- The watch is off until the user turns it on. It never changes a report by itself: it proposes a
  version, which the owner approves or dismisses. A proposal is never served through a share link
  and does not restart the retention period; approving it does. Notifications are in Depsie only.
- The watch keeps a snapshot per report of the watched facts (version, vulnerabilities,
  deprecation, latest release date). It checks the package version recorded in the report.
- A report has at most one pending proposal, built from its latest version; adding a new version
  drops it.
- The snapshot, the watch's memory per report (each finding with the facts it shows, whether it
  was dismissed, when the report was last checked and investigated) and its proposal are deleted
  with the report, when it expires or is deleted, and with the account.
- Chat has its own cap of 30 turns per user per day, apart from the 10 reports a day. A turn that
  creates a report also counts as one report; a failed turn counts. One MCP `createReport` call is
  one report. The other MCP tools make no AI call and have a per-user hourly request limit. The
  watch has its own limits (one run a day, at most one investigation per report every 3 days, 3
  per user and 100 across all users a day) and uses neither.
- MCP can read the user's own reports and create new ones, but not write versions directly.
- Signed-in users see their own usage (reports and tokens per day, and today's reports against
  the daily cap) on a usage page, with no dollar amount.
- No teams and no package policy; see Later in `plan-platform.md`.

## Plan parts by use case

| Part                                           | Use case                                          |
| ---------------------------------------------- | ------------------------------------------------- |
| Platform 1: Product requirements               | All: sets the use cases                           |
| Platform 2: Regression check and feature flags | All: keeps the product working                    |
| Platform 3: Drizzle ORM and migrations         | All: keeps the product working                    |
| Platform 4: Accounts and limits                | 2, 3, 4, 5: needed for private reports and limits |
| Platform 5: Saved reports and links            | 2                                                 |
| Platform 6: History, freshness and export      | 3                                                 |
| Platform 7: Smoke test before release          | All: keeps the product working                    |
| Platform 8: Observability and usage            | All: shows time, cost and errors                  |
| Agents 1: Eval suite and baseline              | All: measures report quality                      |
| Agents 2: Tool layer                           | 4, 5, 6                                           |
| Agents 3: MCP server                           | 5                                                 |
| Agents 4: Chat about a saved report            | 4                                                 |
| Agents 5: Chat edits a saved report            | 4                                                 |
| Agents 6: Chat creates a report                | 4                                                 |
| Agents 7: Watch agent on Cloud Run             | 6                                                 |
| Agents 8: MCP sign-in with OAuth               | 5                                                 |
| Agents 9: Failure drill                        | All: keeps the product working                    |
| Agents 10: Watch agent on Agent Runtime        | 6                                                 |
| Agents 11: README and demo                     | All: explains the product                         |
