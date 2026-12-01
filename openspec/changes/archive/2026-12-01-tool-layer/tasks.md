# Tasks

## 1. Shared functions the tools and the pipeline use

- [x] 1.1 Load superpowers:test-driven-development with the Skill tool. Export `search()` from `candidates.ts` as `searchPackages()` and export `resolveLatest()`; move the OSV `settle()` call into an exported `fetchVulnerabilityGroup(name, version)` in `packageData.ts` that `fetchPackageData()` calls; export `REPORT_TIMEOUT_MS` from `report.ts`. Add failing direct tests for `searchPackages()` (download floor) and `fetchVulnerabilityGroup()` (data, and `unavailable` on an OSV failure) in the existing test files, then make them pass with the existing candidate and package data tests unchanged. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter server test candidates packageData` passes, then `pnpm lint` and `pnpm test`
- [x] 1.2 Load superpowers:test-driven-development with the Skill tool. Add a failing test in `reports.test.ts` that `appendVersion()` writes the source it is given (`chat`); add the `source` parameter and pass `'refresh'` from the refresh route. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter server test reports app` passes with the refresh tests unchanged, then `pnpm lint` and `pnpm test`

## 2. Tool module

- [x] 2.1 Load superpowers:test-driven-development with the Skill tool. Create `server/src/tools.ts` with the tool shape, `ToolContext`, `ToolError` (`input`, `not_found`), the `tools` object and `runTool()` (design.md), plus `searchPackages`, `getPackageData` and `checkVulnerabilities`. In `tools.test.ts` with the fixtures, write failing tests first: the tool set has exactly the five names and no `createReport` (the last two added in 2.2 and 2.3); an unknown tool, a missing name and an extra `userId` field are input errors with no outside call; each tool returns the expected shape; an unknown package is `not_found`; without a version the latest is used. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter server test tools` passes, then `pnpm lint` and `pnpm test`
- [x] 2.2 Load superpowers:test-driven-development with the Skill tool. Add `getReport` with failing tests first (PGlite, two signed-in users): the owner gets the latest version and a given version; another user's, an expired, a missing and a non-uuid id are the same `not_found`, or an input error for the non-uuid. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter server test tools` passes, then `pnpm lint` and `pnpm test`
- [x] 2.3 Load superpowers:test-driven-development with the Skill tool. Add `saveReportVersion` with failing tests first: 2 known names append version 2 comparing exactly those, with the context's source, and return it; 0, 6 or repeated names are input errors with no outside call; an unknown name is `not_found` naming it, with no AI call and nothing saved; a context whose report another user owns, or a null `reportId`, is `not_found` with no outside call; a comparison citing an unfetched field throws `AiError` and saves nothing. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter server test tools` passes, then `pnpm lint` and `pnpm test`
- [x] 2.4 Add `src/tools.ts` to the code structure in `server/AGENTS.md` (tools, context, errors, that callers add limits and flags, and that `createReport` is Part 3's) and verify every existing report, refresh and endpoint test passes unchanged: `git diff master --stat -- '*.test.ts'` shows only added tests, and `pnpm lint`, `pnpm test` and `pnpm e2e` pass

## 3. Review

- [x] 3.1 Load superpowers:requesting-code-review with the Skill tool, then reproduce and fix every Critical and Important finding

## Workflow follow-up

- After archiving, check off Part 2's substeps in `docs/plan-agents.md` and record the decision that `createReport` is not in the tool module (2026-12-01).
