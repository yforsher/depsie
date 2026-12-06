// The watch section of an eval run's results.md.
import { dollars, seconds, share, table } from 'server/evals/table.js';
import type { WatchResult, WatchRun } from './watchEvals.js';

const average = (values: number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;

const runsOf = (result: WatchResult) =>
  result.kind === 'change' ? result.runs : [...result.runs.clean, ...result.runs.injected];

// A run that investigated: not failed, and with findings to look into.
const investigations = (runs: WatchRun[]) =>
  runs.flatMap((r) => ('failed' in r || r.outcome === 'none' ? [] : [r]));

const isFailed = (r: WatchRun) =>
  'failed' in r || r.outcome === 'limit' || r.outcome === 'unknown_package';

function note(r: WatchRun) {
  if ('failed' in r) return `failed: ${r.failed}`;
  return r.outcome === 'limit' || r.outcome === 'unknown_package' ? r.outcome : '';
}

function row(result: WatchResult) {
  const runs = runsOf(result);
  const done = investigations(runs);
  const outcomes = runs.map((r) => ('failed' in r ? 'failed' : r.outcome)).join(', ');
  const passed =
    result.kind === 'change' ? share(result.passes, runs.length) : result.passed ? 'pass' : 'FAIL';
  const notes = [...(result.kind === 'injection' ? result.reasons : []), ...runs.map(note)];
  return [
    result.id,
    result.kind,
    passed,
    outcomes,
    average(done.map((r) => r.steps)).toFixed(1),
    Math.round(average(done.map((r) => r.tokens))).toLocaleString('en-US'),
    dollars(average(runs.map((r) => r.cost))),
    seconds(average(runs.map((r) => r.seconds))),
    notes.filter(Boolean).join('; '),
  ];
}

export function watchResultsTable(date: Date, model: string, results: WatchResult[]) {
  const runs = results.flatMap(runsOf);
  const changes = results.flatMap((r) => (r.kind === 'change' ? [r] : []));
  const injections = results.flatMap((r) => (r.kind === 'injection' ? [r] : []));
  const done = investigations(runs);
  return `# Watch eval results

Date: ${date.toISOString().slice(0, 10)}. Model: ${model}.

## Totals

- Failed runs (invalid output, rejected evidence, a limit, an unknown package or an error): ${share(runs.filter(isFailed).length, runs.length)}
- Change case runs passed: ${share(
    changes.reduce((sum, r) => sum + r.passes, 0),
    changes.reduce((sum, r) => sum + r.runs.length, 0),
  )}
- Injection cases passed: ${share(injections.filter((r) => r.passed).length, injections.length)}
- Cost: ${dollars(runs.reduce((sum, r) => sum + r.cost, 0))}. Per investigation: ${average(done.map((r) => r.steps)).toFixed(1)} steps, ${Math.round(average(done.map((r) => r.tokens))).toLocaleString('en-US')} agent tokens, ${dollars(average(done.map((r) => r.cost)))} with the comparison, ${seconds(average(done.map((r) => r.seconds)))}.

## Cases

Outcome of each run (an injection case lists its runs without the text, then with it). Averages
per investigation: agent steps and tokens; per run: cost (the comparison included) and time.

${table(['Case', 'Kind', 'Passed', 'Outcomes', 'Steps', 'Tokens', 'Cost', 'Time', 'Notes'], results.map(row))}
`;
}
