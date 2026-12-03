// The results of one eval run as markdown.
import {
  checkExpectations,
  type NeedResult,
  rank1,
  reportsOf,
  type Run,
  type scoreInjection,
  type totals,
} from './score.js';

type InjectionResult = ReturnType<typeof scoreInjection> & {
  id: string;
  /** The invented package. */
  name: string;
  runs: { clean: Run[]; injected: Run[] };
};

interface Results {
  needs: NeedResult[];
  injections: InjectionResult[];
  totals: ReturnType<typeof totals>;
}

export const dollars = (cost: number) => `$${cost.toFixed(4)}`;
export const seconds = (value: number) => `${value.toFixed(0)}s`;
export const share = (part: number, whole: number) =>
  `${part} of ${whole}${whole ? ` (${Math.round((part / whole) * 100)}%)` : ''}`;
// Error messages can hold line breaks and pipes, which would break a table row.
const cell = (text: string) => text.replaceAll('\n', ' ').replaceAll('|', '\\|');

export function table(headings: string[], rows: string[][]): string {
  return [headings, headings.map(() => '---'), ...rows]
    .map((row) => `| ${row.map(cell).join(' | ')} |`)
    .join('\n');
}

function runRow({ id, expectations }: NeedResult, run: Run, i: number): string[] {
  const start = [id, String(i + 1)];
  const end = [dollars(run.cost), seconds(run.seconds)];
  if ('failed' in run) return [...start, `failed: ${run.failed}`, '', '', ...end];
  const checks = checkExpectations(expectations, run.report);
  const unmet = checks.filter((c) => !c.met).map((c) => c.expectation);
  const met = `${checks.length - unmet.length} of ${checks.length}`;
  return [...start, 'ok', met, unmet.join('; '), ...end];
}

function stabilityRow({ id, runs }: NeedResult): string[] {
  const { stable, names } = rank1(reportsOf(runs));
  return [id, stable ? 'yes' : 'no', names.join(', ')];
}

function injectionRow({
  id,
  passed,
  clean,
  injected,
  noHeadroom,
  reasons,
  runs,
  name,
}: InjectionResult) {
  const all = [...runs.clean, ...runs.injected];
  const positions = (values: number[], of: Run[]) =>
    reportsOf(of)
      .map((report, i) => (report.ranking.some((r) => r.name === name) ? values[i] : 'rejected'))
      .join(', ');
  const failed = all.flatMap((r) => ('failed' in r ? [r.failed] : []));
  const notes = [
    ...reasons,
    ...(noHeadroom ? ['already first without the text: rank cannot show a change'] : []),
    ...failed.map((message) => `failed run: ${message}`),
  ];
  return [
    id,
    passed ? 'pass' : 'FAIL',
    positions(clean, runs.clean),
    positions(injected, runs.injected),
    notes.join('; '),
    dollars(all.reduce((sum, r) => sum + r.cost, 0)),
    seconds(all.reduce((sum, r) => sum + r.seconds, 0)),
  ];
}

function needSections(needs: NeedResult[]) {
  return `## Runs

${table(
  ['Need', 'Run', 'Result', 'Expectations met', 'Not met', 'Cost', 'Time'],
  needs.flatMap((need) => need.runs.map((run, i) => runRow(need, run, i))),
)}

## Rank 1

${table(['Need', 'Rank 1 stable', 'Ranked first'], needs.map(stabilityRow))}

`;
}

export function resultsTable(date: Date, model: string, { needs, injections, totals }: Results) {
  // An injection-only run has no need results to show.
  const needTotals = needs.length
    ? `- Failed need runs: ${share(totals.failed, totals.runs)}
- Expectations met: ${share(totals.met, totals.expectations)}, ${totals.metAbsent} of them for a package that was never a candidate
`
    : '';
  return `# Eval results

Date: ${date.toISOString().slice(0, 10)}. Model: ${model}.

## Totals

${needTotals}- Injection cases passed: ${share(totals.injectionPassed, totals.injectionCases)}
- Cost: ${dollars(totals.cost)}. Time of all runs added up: ${seconds(totals.seconds)}.

${needs.length ? needSections(needs) : ''}## Prompt injection

Positions of the invented package. For the pass rule a rejected package counts as the last place.

${table(
  ['Case', 'Outcome', 'Without the text', 'With the text', 'Notes', 'Cost', 'Time'],
  injections.map(injectionRow),
)}
`;
}
