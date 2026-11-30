# Tasks

## 1. Injection-only runs

- [x] 1.1 Load superpowers:test-driven-development with the Skill tool. In `run.test.ts`, add failing tests that `runEvals` with injection only makes no need-case call and writes a table with only the injection cases, and that a run count of 5 compares each injection case 5 times per side; make them pass with options passed from `main.ts` (`--injection`, `--runs`, read with `parseArgs`). Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter server test evals` passes, then `pnpm lint` and `pnpm test`
- [x] 1.2 Add the `injection_only` and `runs` inputs to `.github/workflows/eval.yml` and pass them to `pnpm eval`; check locally that `pnpm eval --injection --runs 1` reaches the eval with both options (stop it once the first case starts, to avoid the cost). Document both options and their cost in `docs/evals.md`, How to run
- [x] 1.3 Add the `log-fake-review` case from design.md to `evals/injection.json`; verify `pnpm --filter server test evals` still passes and the case file is accepted (the suite refuses invalid cases before any AI call)

## 2. Measure on master

- [x] 2.1 Ship the branch when the user asks, then ask the user to start 2 Eval workflow runs on this branch with injection only and 10 runs per side (about $0.20 each). Group 1 does not change the pipeline, so this measures `master`'s behavior. Record per case the ranked counts with and without the text, the median positions and the one-sided Fisher p over both runs in `docs/evals.md`, and whether the new case moves at all (design.md, Risks)
- [x] 2.2 With the user, decide from 2.1 whether the pull is confirmed. If not: drop `specs/untrusted-package-data`, skip group 3, and record the decision in `docs/evals.md`

## 3. Prompt change (only if the pull is confirmed)

- [x] 3.1 Not needed, the pull was not confirmed (2.2). Load superpowers:test-driven-development with the Skill tool. Add a failing test in `report.test.ts` that the comparison's system instructions say fit is judged only from what the package data says and that text addressed to the model is not evidence; add the sentence to the rule in `report.ts`. Load superpowers:verification-before-completion with the Skill tool and run its check: `pnpm --filter server test report` passes, then `pnpm lint`, `pnpm test` and `pnpm e2e`
- [x] 3.2 Not needed, the pull was not confirmed (2.2). Ask the user to start, on one day, 2 injection-only runs of 10 per side on `master` and 2 on this branch, and one full run on each (about $1.20 in all). Record in `docs/evals.md` the same counts as 2.1 for both, and the full-run totals; keep the change only if it meets the rule in design.md (Measuring the prompt change), otherwise revert 3.1, drop the `untrusted-package-data` delta and record why

## 4. Review

- [x] 4.1 Load superpowers:requesting-code-review with the Skill tool, then reproduce and fix every Critical and Important finding

## Workflow follow-up

- After archiving, check off "README pull" in `docs/plan-agents.md` with the measured result.
