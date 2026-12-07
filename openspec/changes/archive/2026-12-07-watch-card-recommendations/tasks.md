# Tasks

## 1. Update the current packages

- [x] 1.1 Load superpowers:test-driven-development with the Skill tool. Let the usage context record the comparison call under `package_update` when the caller sets it, and count `package_update` with `query_expansion` in `reportsToday` and in the usage page's report count (spec usage-limits, Daily report caps; design.md, Counting). Failing tests first in `limits.test.ts` and `usage.test.ts`: 9 reports and 1 update give 429 on the next report; the usage page counts 10. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter server test limits usage` passes, then `pnpm lint` and `pnpm test`
- [x] 1.2 Load superpowers:test-driven-development with the Skill tool. Add `POST /api/reports/:id/watch/update` (spec report-watch, The owner updates the current packages; design.md, Route): owner only, behind `accounts` and `watch`, the hourly limiter and the daily cap, then `saveReportVersion` with the latest version's ranked names, source `watch`. Failing Supertest tests first in `server/src/watch/routes.test.ts`: the new version compares exactly the ranked packages at their latest versions; another user gets 404 with no outside call; the flag off gives 404; a pending proposal is gone afterwards; the daily cap gives 429 with no AI call. Update `server/AGENTS.md`. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter server test watch` passes, then `pnpm lint` and `pnpm test`

## 2. The watch card

- [x] 2.1 Load superpowers:test-driven-development with the Skill tool. Lead the card with the proposal block (spec report-watch, The watch card leads with the proposal's recommendation; design.md, Layout): "A different package now ranks first: <name> <version>" or "<name> still ranks first in a fresh comparison", the proposal's summary with evidence, the ranking changes, "Approve the new ranking", "Dismiss" and "Show the full comparison"; remove the proposal line from the package groups. Failing tests first in `WatchPanel.test.tsx` for both headlines, the summary and the order (proposal above the findings), and no block without a proposal. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter client test` passes, then `pnpm lint` and `pnpm test`
- [x] 2.2 Load superpowers:test-driven-development with the Skill tool. Rework each package block (spec report-watch, A package's findings say what its latest version fixes): "If you keep <package>: update to <latest>" as its heading, the checklist (fixed, added, major version), the advisory cards folded under "N advisories fixed", and "Update the current packages" once per card, calling the new route and reloading the report and the watch panel. Failing tests first for each scenario of that requirement and for the button's request and reload. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter client test` passes, then `pnpm lint` and `pnpm test`
- [x] 2.3 Load superpowers:test-driven-development with the Skill tool. The merged form (spec report-watch, The card merges the two recommendations when they agree): one block "Update <package> to <latest>" with the ranking changes, "Approve the update" and "Dismiss", no update button. Failing tests first: a proposal ranking axios 1.22.0 first merges; one ranking undici first does not; one keeping axios first but at an affected version does not. Update `client/AGENTS.md`. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter client test` passes, then `pnpm lint` and `pnpm test`

## 3. Check

- [x] 3.1 Run the app locally on a Neon branch with the watch on, prepare an axios 0.21.1 report and a ws 8.17.0 report as in the watch-agent local run, and with the user check both card forms and "Update the current packages" (a new version with the same packages at their latest versions, the proposal gone). Then `pnpm e2e` (both tests pass; the Windows exit hang is known) and delete the branch with the user's approval

## 4. Review

- [x] 4.1 Load superpowers:requesting-code-review with the Skill tool, then reproduce and fix every Critical and Important finding

## Workflow follow-up

- Ship and release (the user's decision), then archive in a separate pull request.
- The live check of agents plan Part 5 resumes with the new card on the prepared live report.
