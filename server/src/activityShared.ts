// What `pnpm activity` and `pnpm day` share: the gcloud and gh calls, the smoke windows, the eval
// costs and the table printing.
import { exec as execCallback } from 'node:child_process';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

// Every outside call is a separate gcloud or gh process that takes seconds, mostly its own
// startup, so the scripts run them in parallel.
const exec = promisify(execCallback);
export const run = async (command: string) => (await exec(command)).stdout;

export const dayOf = (time: string | Date) => new Date(time).toISOString().slice(0, 10);
export const nextDay = (day: string) => dayOf(new Date(Date.parse(day) + 86_400_000));
export const money = (n: number) => `$${n.toFixed(4)}`;

// A UTC date range, both ends included.
export type Range = { from: string; to: string };

export type Build = {
  status: string;
  createTime: string;
  steps: { id: string; timing?: { startTime: string; endTime: string } }[];
};

export const listBuilds = async ({ from, to }: Range) =>
  JSON.parse(
    await run(
      `gcloud builds list --filter="create_time>=${from} AND create_time<${nextDay(to)}" --format=json`,
    ),
  ) as Build[];

export const failed = (b: Build) =>
  b.status !== 'SUCCESS' && !['QUEUED', 'PENDING', 'WORKING'].includes(b.status);

// gh lists 20 runs unless told otherwise.
const ghRuns = async (workflow: string, { from, to }: Range, fields: string) =>
  JSON.parse(
    await run(
      `gh run list --workflow ${workflow} --created ${from}..${to} --limit 1000 --json ${fields}`,
    ),
  );

export type SmokeLiveRun = { createdAt: string; updatedAt: string };
export const smokeLiveRuns = (range: Range): Promise<SmokeLiveRun[]> =>
  ghRuns('smoke-live.yml', range, 'createdAt,updatedAt');

// The deploy's Smoke step and the "Smoke live" workflow both write US rows to production. A row
// counts as smoke when it falls in one of these windows, plus a minute for the last writes.
export function smokeWindows(builds: Build[], live: SmokeLiveRun[]) {
  const fromBuilds = builds.flatMap((b) =>
    b.steps
      .filter((s) => s.id === 'Smoke' && s.timing)
      .map((s) => ({ start: s.timing!.startTime, end: s.timing!.endTime })),
  );
  const fromLive = live.map((r) => ({ start: r.createdAt, end: r.updatedAt }));
  return [...fromBuilds, ...fromLive].map(({ start, end }) => ({
    start: Date.parse(start),
    end: Date.parse(end) + 60_000,
  }));
}
export type Window = ReturnType<typeof smokeWindows>[number];

export const isSmoke = (windows: Window[], e: { at: Date; country: string | null }) =>
  e.country === 'US' && windows.some((w) => +e.at >= w.start && +e.at <= w.end);

// Downloaded artifacts, one folder per run. Emptied at each start, so a failed run's leftovers go
// with the next one; kept after the script ends, to look at.
const downloads = join(tmpdir(), 'depsie-activity');

// An eval run's totals are only in its results.md, inside the eval-results artifact.
export async function evalRuns(range: Range) {
  rmSync(downloads, { recursive: true, force: true });
  type GhRun = {
    databaseId: number;
    createdAt: string;
    updatedAt: string;
    conclusion: string;
    headBranch: string;
    headSha: string;
  };
  const runs: GhRun[] = await ghRuns(
    'eval.yml',
    range,
    'databaseId,createdAt,updatedAt,conclusion,headBranch,headSha',
  );
  return Promise.all(
    runs.map(async (r) => {
      const results = await evalResults(r.databaseId);
      // A results.md line such as "- Cost: $0.1744. Time ..." or "- Injection cases passed: 5 of
      // 5 (100%)", up to its first comma or full stop; undefined when the run has no such line.
      const total = (label: string) =>
        results?.match(new RegExp(`^- ${label}: (.+?)(?:[,.] |\\.?$)`, 'm'))?.[1];
      const cost = total('Cost');
      return {
        id: r.databaseId,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        day: dayOf(r.createdAt),
        conclusion: r.conclusion,
        branch: r.headBranch,
        commit: r.headSha.slice(0, 7),
        cost: cost === undefined ? undefined : Number(cost.slice(1)),
        injectionPassed: total('Injection cases passed'),
        expectationsMet: total('Expectations met'),
        failedNeedRuns: total('Failed need runs'),
      };
    }),
  );
}

// Undefined while the run has no artifact: still running, or cancelled before the upload.
async function evalResults(runId: number) {
  const count = await run(
    `gh api repos/{owner}/{repo}/actions/runs/${runId}/artifacts --jq ".total_count"`,
  );
  if (count.trim() === '0') return undefined;
  const dir = join(downloads, String(runId));
  await run(`gh run download ${runId} -n eval-results -D "${dir}"`);
  const results = readdirSync(dir, { recursive: true, encoding: 'utf8' }).find((f) =>
    f.endsWith('results.md'),
  );
  return readFileSync(join(dir, results!), 'utf8');
}

// A header can be two lines ("first\nsecond"), so the columns stay narrow. Cells are padded to
// each column's widest line, so the table lines up in a terminal.
export function printTable(header: string[], rows: string[][]) {
  const lineCount = header.some((h) => h.includes('\n')) ? 2 : 1;
  const headerLines = Array.from({ length: lineCount }, (_, n) =>
    header.map((h) => h.split('\n')[n] ?? ''),
  );
  const all = [...headerLines, ...rows];
  const widths = header.map((_, i) => Math.max(...all.map((cells) => cells[i]!.length)));
  const line = (cells: string[]) => `| ${cells.map((c, i) => c.padEnd(widths[i]!)).join(' | ')} |`;
  const separator = line(widths.map((w) => '-'.repeat(w)));
  console.log([...headerLines.map(line), separator, ...rows.map(line)].join('\n'));
}
