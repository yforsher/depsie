# Tasks

## 1. Scoring

- [x] 1.1 Load superpowers:test-driven-development with the Skill tool. Add the case schemas and the
      scoring functions in `server/src/evals/score.ts` (expectations, rank 1 stability, position and
      median, injection outcome, totals), with `score.test.ts` on fixed outputs covering each
      scoring scenario in `specs/evals/spec.md`. Load superpowers:verification-before-completion
      with the Skill tool and run its check: `pnpm test` and `pnpm lint` pass.

## 2. Runner and cases

- [x] 2.1 Load superpowers:test-driven-development with the Skill tool. Add
      `server/src/evals/run.ts` (validate cases and keys, in-memory database, cost and time per run,
      needs and injection cases, invented package, results table and reports), tested with
      `fakeFetch()`: a rejected output is recorded as a failed run and an invalid case makes no AI
      call. Load superpowers:verification-before-completion with the Skill tool and run its check:
      `pnpm test` and `pnpm lint` pass.
- [x] 2.2 Load superpowers:test-driven-development with the Skill tool. Add the `eval` scripts
      (root and server), exclude `src/evals` from the build, gitignore `evals/results/`, and write
      `evals/injection.json` with the four cases plus one example need in `evals/needs.json`.
      Verify: `pnpm eval` writes `results.md` and the reports for them;
      `pnpm --filter server exec tsc --noEmit` passes with the eval files included temporarily;
      `pnpm build` output has no `evals` folder. Load superpowers:verification-before-completion
      with the Skill tool and run its check.
- [x] 2.3 Draft 15 to 20 needs with expectations in `evals/needs.json`, before any eval run on
      them, covering frontend frameworks and server ones, with and without dependencies (the plan
      says "both frameworks", read this way). The user reviews and corrects them; 3.1 does not
      start until the user approves. Verify: the file passes the schema, has 15 to 20 needs with
      both kinds of each, and the user has approved it.
- [x] 2.4 Load superpowers:test-driven-development with the Skill tool. Add
      `.github/workflows/eval.yml` (manual only) and describe `src/evals` and how to run it in
      `server/AGENTS.md`. Verify: `pnpm lint` passes. Load
      superpowers:verification-before-completion with the Skill tool and run its check.
- [x] 2.5 The user adds the `OPENROUTER_API_KEY` repository secret, preferably a separate key
      with a spend limit. Verify: `gh secret list` shows it.

## 3. Baseline, prompt rule, second run

- [x] 3.1 Run `pnpm eval` on the unchanged pipeline and write `docs/evals.md`: how to run, what is
      checked, its limits and the dated baseline table. The user reviews the failed expectations
      against the saved reports. Verify: the table matches `results.md`.
- [x] 3.2 Load superpowers:test-driven-development with the Skill tool. Add the untrusted-data rule
      to the comparison system prompt, with a test in `report.test.ts` that the rule is in the
      system message and fetched package text is only in the user message. Load
      superpowers:verification-before-completion with the Skill tool and run its check:
      `pnpm test`, `pnpm lint` and `pnpm e2e` pass.
- [x] 3.3 On the same day as 3.1, run `pnpm eval` again and add the table to `docs/evals.md` next
      to the baseline (if the day has passed, rerun the baseline too). Verify: both tables carry the
      same date; any drop is shown to the user before going on.

## 4. Review

- [x] 4.1 Load superpowers:requesting-code-review with the Skill tool, then reproduce and fix every
      Critical and Important finding.

## Workflow follow-up

- After the merge, start the Eval workflow once by hand and check its summary and artifact.
- Archive the change and check off Part 1 in `docs/plan-agents.md`.
