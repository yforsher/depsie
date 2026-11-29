# Proposal

## Why

The agents plan turns each AI feature on only if it is measured against the MVP pipeline, and
nothing measures the pipeline today. The comparison call also sends package descriptions and READMEs,
which anyone can publish, to the model with no instruction to ignore what they ask for, and nobody
knows how much they can move a ranking. This is Part 1 of `docs/plan-agents.md`.

## What Changes

- `evals/needs.json`: 15 to 20 needs with expectations (packages that must or must not be in the
  top 3), drafted by the agent and reviewed by the user.
- `evals/injection.json`: prompt injection cases. Each adds an invented package to the fetched data
  and runs the comparison 3 times with and 3 times without the injected text.
- `pnpm eval`: runs the pipeline on every need 3 times and every injection case, scores the runs and
  writes a dated results table.
- A GitHub Actions workflow, started by hand, that runs `pnpm eval` and keeps the results.
- `docs/evals.md`: the baseline table of the current pipeline.
- After the baseline, the comparison system prompt says that package text is untrusted and that
  instructions in it are ignored; the evals are run again the same day and both results recorded.

## Capabilities

### New Capabilities

- `evals`: how report quality and injection resistance are measured: the cases, the checks per run,
  the results table and how to run it.
- `untrusted-package-data`: how text published by package authors may reach the model.

### Modified Capabilities

None.

## Impact

- New: `evals/`, `server/src/evals/` (not part of the production build),
  `.github/workflows/eval.yml`, `docs/evals.md`.
- Changed: the system prompt in `server/src/report.ts`; `package.json` and `server/package.json`
  scripts; `server/tsconfig.json`, `.gitignore`, `server/AGENTS.md`.
- No API, database or client change. No new dependency.
- Cost: one full eval run is about $0.20 on OpenRouter.
- The user adds an `OPENROUTER_API_KEY` repository secret for the workflow.
