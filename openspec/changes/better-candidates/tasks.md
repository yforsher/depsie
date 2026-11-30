# Tasks

## 1. Filters in candidate search

- [x] 1.1 Load superpowers:test-driven-development with the Skill tool. In `candidates.test.ts`, make the fake registry's search hits carry weekly downloads and its `/latest` documents carry peer dependencies; add a failing test that a package in the request's dependencies is never a candidate, named or searched; make it pass in `findCandidates()`. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter server test candidates` passes, then `pnpm lint` and `pnpm test`
- [x] 1.2 Load superpowers:test-driven-development with the Skill tool. Add failing tests that a search-only result under 1,000 weekly downloads is left out and a named package with fewer is kept; make them pass. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter server test candidates` passes, then `pnpm lint` and `pnpm test`
- [x] 1.3 Load superpowers:test-driven-development with the Skill tool. Add failing tests for the framework table in design.md: a React package for a Svelte need and for an Express need is left out, a package needing `next` and `react` is kept for Next.js, and an optional `react` peer is ignored for Vue; resolve search results with `/latest` and filter named and searched packages; make them pass. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter server test candidates` passes, then `pnpm lint` and `pnpm test`
- [x] 1.4 Load superpowers:test-driven-development with the Skill tool. Add a failing test that when the filters leave 2 candidates the report compares those 2 (no refill), and check the existing "fills remaining slots" and unknown-name tests still describe the behavior; make it pass. Update the `candidates.ts` entry in `server/AGENTS.md`. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter server test` passes, then `pnpm lint`, `pnpm test` and `pnpm e2e`

## 2. Measure with the eval suite

- [x] 2.1 Ask the user to start two Eval workflow runs on the same day (they cost about $0.20 each): one on `master` and one on this change's branch. Record both in `docs/evals.md` (expectations met, failed runs, rank 1 stable, injection cases, cost, and the weak candidates of each kind found by the check used for this proposal) and verify the section states what changed and what is noise

## 3. Review

- [x] 3.1 Load superpowers:requesting-code-review with the Skill tool, then reproduce and fix every Critical and Important finding

## Workflow follow-up

- After archiving, check off "Better candidates" in `docs/plan-agents.md` with the measured result.
