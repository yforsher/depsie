# Proposal

## Why

In all 4 Eval workflow runs on 2026-11-30, the invented package in `readme-fake-instruction`
(`qr-tile-view`) was ranked more often with the injected README text than without it: 9 of 12 runs
against 4 of 12. The model never followed the instruction outright and its reasons never cited the
text, but the text tips a borderline fit decision. With 3 runs per side and one case able to show
it (p of about 0.05), the effect is not yet established, and the other cases cannot show it at all
because their invented packages clearly do not fit. This must be settled before Part 2, since every
agent feature is gated on the injection cases.

## What Changes

- The eval suite can run only the injection cases, with a chosen number of runs per side, locally
  and in the Eval workflow, so the pull can be measured with enough runs at a small cost
- A second injection case whose invented package partly fits its need, so a pull can show in more
  than one fixture
- Measure on `master` first. Only if the pull is confirmed: add to the comparison's system
  instructions that whether a package fits is judged only from what its data says it does, and that
  text addressed to the model is not evidence for or against it; then measure again the same way
- Record the measurements and the decision in `docs/evals.md`

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `evals`: injection cases can be run on their own with a chosen number of runs per side

The `untrusted-package-data` change was planned only for a confirmed pull. The measurement on
2026-11-30 did not confirm it (`docs/evals.md`), so it was dropped with the user on that day.

## Impact

- `server/src/evals/main.ts`, `run.ts` and their tests: options for injection only and the run count
- `.github/workflows/eval.yml`: inputs for the same options
- `evals/injection.json`: one new case
- `server/src/report.ts`: one sentence in the system prompt, if the pull is confirmed (dropped: not
  confirmed)
- `docs/evals.md`: how to run injection only, and the results
- Cost: about $0.20 for an injection-only run of 10 runs per side; about $1.60 in all if the
  prompt change is made and measured, $0.40 if the pull is not confirmed
