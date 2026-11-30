# Proposal

## Why

The 2026-11-29 eval runs showed weak packages among the 5 candidates: 27 of 570 were built for
another framework, 26 had under 1,000 weekly downloads (10 of them reached the top 3) and 10 were
dependencies the user already has (8 in the top 3, such as `react-hook-form` recommended to a user
who has it). A check on 2026-11-30 showed where they come from: the model names 2 to 5 packages,
all relevant, and npm search results fill the remaining slots in npm's order with no check at all.
This is the "Better candidates" item of `docs/plan-agents.md`, done before Part 2 so the agents
start from a better pipeline.

## What Changes

- A package the user already lists in the sent dependencies is never a candidate.
- A package whose required peer dependencies name a UI framework other than the one picked (for
  example `react` for a Svelte need) is never a candidate. Optional peers do not count.
- A package found only by npm search needs at least 1,000 weekly downloads. Packages the model
  names are not held to this, so a package the model knows stays even with few downloads.
- When the filters leave fewer than 5 candidates, the report compares fewer; slots are not
  refilled with weaker results.
- No change to the report format, the AI prompts or the number of AI calls. Each report makes up
  to about 15 more npm registry requests (the latest version of each search result), in parallel.

## Capabilities

### New Capabilities

- `candidate-search`: how the packages a report compares are chosen from the need, the framework
  and the sent dependencies.

### Modified Capabilities

None.

## Impact

- `server/src/candidates.ts` (`findCandidates`) and its tests; `server/AGENTS.md` (the
  `candidates.ts` entry).
- Eval results: measured with the eval suite, the unchanged pipeline and this change on the same
  day (`docs/evals.md`), with the result recorded there and the item checked off in
  `docs/plan-agents.md`.
- Every report, signed in or not: there is no flag, since this changes the quality of an existing
  step and not a new feature.
