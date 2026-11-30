# Design

## Context

`findCandidates()` (`server/src/candidates.ts`) asks the model for up to 3 keyword phrases and up
to 5 package names, resolves each name with `GET /<name>/latest`, runs one npm search per phrase
(5 results each) and returns the first 5 distinct packages, named ones first. Search results are
used as npm returns them. The check on 2026-11-30 (one query expansion per affected eval need)
found every weak candidate among the search results, and every named package relevant.

## Goals / Non-Goals

**Goals:**

- Remove the three kinds of weak candidate the evals found, in code, with no extra AI call.
- Keep the step's cost and time close to today's.

**Non-Goals:**

- Changing the query expansion prompt. The model's names were good; the noise is search.
- Ranking search results by our own score, or asking for more search results to refill slots.
- A feature flag. This improves an existing step rather than adding a feature, and is gated by
  the eval comparison instead.

## Decisions

**Filter in code, not in the prompt.** Telling the model to avoid the user's dependencies or
another framework would not reach search results, which never pass through the model in this step.
Code filters are also exact and testable.

**Downloads from the search response.** npm search returns `downloads.weekly` with each result, so
this filter costs no request. The threshold of 1,000 a week is under every package an eval
expected in the top 3 and above every little-used package that reached it (at most 400 a week).
It applies to search results only: the reason search exists is to catch packages newer than the
model's training data, and those that are also little used are the ones a threshold must give up.
A named package is one the model already knows, so it is not held to it.

No signal found on 2026-11-30 tells a good new package from a weak one cheaply. Of the 16
little-used packages search returned in the eval runs and that check, 9 were years old and 6 were
created in 2026, and all were weak; two of the new ones reached the top 3. So an age exemption
would let them back in, a repository is no sign (one of the new weak ones has it), npm's search
scores are all 1, and GitHub stars would add a call per search result. Dropped packages are not
logged: no check would read them. The loss is accepted, not measured.

**Peer dependencies from `/latest`, for search results only.** Search results carry no peer
dependencies. When the named packages leave a slot free, each search result that survives the free
filters is resolved with `GET /<name>/latest`, as named packages already are, in parallel. That
document has `peerDependencies` and `peerDependenciesMeta`; peers marked `optional: true` are
ignored (zustand lists `react` as optional and works without it). The version taken is the one
`/latest` returns for both kinds, so search and named packages agree.

Named packages are not checked. The code review found leading server packages that require
`react` because they render with it: `ink` (terminal UIs), `@react-pdf/renderer` and
`@react-email/components`. Checking them would drop `ink` from a Node.js need for a terminal UI.
In the evidence every named package was relevant and every wrong-framework one came from search.
Alternative considered: allowing `react` for the server frameworks, which would let React UI
packages from search back in for them.

**No lookups that cannot be used.** When the named packages already fill all 5 slots, search
results are not looked up: a failed lookup throws `NpmError` and fails the report, and a package
the report would not show must not do that.

**Which framework allows which peers.** One table in `candidates.ts`:

| Framework    | UI peers allowed       |
| ------------ | ---------------------- |
| React        | react, react-dom       |
| Next.js      | next, react, react-dom |
| React Native | react-native, react    |
| Vue          | vue                    |
| Nuxt         | nuxt, vue              |
| Angular      | @angular/core          |
| Svelte       | svelte                 |
| Solid        | solid-js               |
| Others       | none                   |

Non-UI peers (for example `express` or `typescript`) are never checked: they do not say which
framework a package is for.

**The user's dependencies by exact name**, for named and searched packages alike. The request
already carries them, filtered in the browser.

**Fewer candidates rather than refilled slots.** More search results would mostly bring more of
the same noise and more requests. A report with 3 good candidates is better than one with 5 where
2 are rejected.

Alternative considered: dropping search entirely. In the 2026-11-30 check almost every search-only
candidate was weak, but search is the only way a package newer than the model can appear, which
the MVP chose on purpose.

## Risks / Trade-offs

- [A new, good package with under 1,000 weekly downloads found only by search is lost] → Accepted.
  It still gets in when the model names it. The evals cannot show this loss: every package they
  expect has far more downloads. They do show a filter that wrongly drops an established package.
- [Fewer candidates can change rankings and the eval expectations] → Compare an eval run of the
  unchanged pipeline with one of this change on the same day, as `docs/evals.md` requires.
- [A package with a wrong or missing peer declaration slips through or is dropped] → The model
  still rejects a wrong-framework package, as it does today.
- [A named package built for another framework stays] → The model rejects it in the comparison,
  as every wrong-framework package in the evals was.
- [Up to 15 more registry requests per report, when slots are free] → They run in parallel with
  the 10 second timeout of the existing requests; a failure behaves like today's npm failure.
