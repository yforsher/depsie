// `pnpm day [--at <YYYY-MM-DD>]`: everything that happened in production on one UTC day (today
// by default): a timeline of visits, reports, deploys and eval runs, the visitors and countries,
// and the AI usage. Needs gcloud and gh signed in.
import { parseArgs } from 'node:util';
import {
  dayOf,
  evalRuns,
  failed,
  isSmoke,
  listBuilds,
  money,
  nextDay,
  printTable,
  smokeLiveRuns,
  smokeWindows,
} from './activityShared.js';
import { productionSql } from './productionDb.js';

const { values } = parseArgs({
  options: { at: { type: 'string', default: dayOf(new Date()) }, help: { type: 'boolean' } },
});
if (values.help) {
  console.log(`Usage: pnpm day [--at <YYYY-MM-DD>]

Everything in production on one UTC day: a timeline of visits, reports, deploys and eval runs,
the visitors and their countries, the eval runs and the AI usage. --at is the day (default today).
For several days side by side: pnpm activity --days <n>`);
  process.exit(0);
}
const day = values.at;
// The day goes into gcloud and gh commands, so only a real date gets through.
if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || dayOf(new Date(`${day}T00:00:00Z`)) !== day) {
  throw new Error(`--at must be a date as YYYY-MM-DD, not ${day}`);
}
const range = { from: day, to: day };

type Event = {
  at: Date;
  kind: string;
  visitor: string;
  country: string | null;
  framework: string | null;
  status: number | null;
};
type Usage = { source: string; signedIn: boolean; calls: number; tokens: number; cost: number };
type SignedIn = { reports: number; refreshes: number; users: number };

// Signed-in numbers come from ai_usage and the user table, which hold the day but no time, so
// they are counts only and never set next to the events timeline.
async function production() {
  const sql = await productionSql();
  const results = await Promise.all([
    sql`
      select at, kind, visitor, country, framework, status from events
      where at >= ${day}::date and at < ${nextDay(day)}::date order by at
    `,
    sql`
      select source, user_id is not null as "signedIn", count(*)::int as calls,
             sum(prompt_tokens + completion_tokens)::int as tokens, sum(cost)::float as cost
      from ai_usage where day = ${day}::date group by 1, 2 order by 1, 2
    `,
    // A report id's first query_expansion call is the report, each later one a refresh.
    sql`
      select count(*) filter (where n = 1)::int as reports,
             count(*) filter (where n > 1)::int as refreshes,
             count(distinct user_id)::int as users
      from (
        select day, user_id, row_number() over (partition by report_id order by id) as n
        from ai_usage
        where source = 'query_expansion' and user_id is not null and report_id is not null
      ) calls
      where day = ${day}::date
    `,
    sql`select count(*)::int as accounts from "user" where created_at::date = ${day}::date`,
  ]);
  return {
    events: results[0] as Event[],
    usage: results[1] as Usage[],
    signedIn: results[2]![0] as SignedIn,
    accounts: (results[3]![0] as { accounts: number }).accounts,
  };
}

const [db, builds, live, evals] = await Promise.all([
  production(),
  listBuilds(range),
  smokeLiveRuns(range),
  evalRuns(range),
]);
const windows = smokeWindows(builds, live);
const smoke = (e: Event) => isSmoke(windows, e);

const clock = (t: string | Date) => new Date(t).toISOString().slice(11, 19);
// The hash is salted per day, so it only tells one visitor from another within this day.
const short = (visitor: string) => visitor.slice(0, 8);
const reportDetail = (e: Event) => `${e.status} ${e.framework ?? ''}`.trim();

type Entry = { at: string | Date; cells: string[] };
const timeline: Entry[] = [
  ...db.events.map((e) => ({
    at: e.at,
    cells: [
      smoke(e) ? 'smoke' : 'real',
      e.kind,
      e.country ?? '?',
      short(e.visitor),
      e.kind === 'report' ? reportDetail(e) : '',
    ],
  })),
  ...builds.flatMap((b) => [
    { at: b.createTime, cells: ['deploy', 'deploy started', '', '', b.status] },
    ...b.steps
      .filter((s) => s.id === 'Smoke' && s.timing)
      .map((s) => ({
        at: s.timing!.startTime,
        cells: ['deploy', 'smoke step', '', '', `until ${clock(s.timing!.endTime)}`],
      })),
  ]),
  ...live.map((r) => ({
    at: r.createdAt,
    cells: ['smoke', 'Smoke live run', '', '', `until ${clock(r.updatedAt)}`],
  })),
  ...evals.map((r) => ({
    at: r.createdAt,
    cells: [
      'eval',
      'eval run',
      '',
      '',
      `${r.conclusion || 'running'}, ${r.cost === undefined ? 'cost ?' : money(r.cost)}`,
    ],
  })),
].sort((a, b) => +new Date(a.at) - +new Date(b.at));

console.log(`Activity on ${day} (UTC)\n\nTimeline\n`);
printTable(
  ['Time (UTC)', 'Who', 'What', 'Country', 'Visitor', 'Detail'],
  timeline.map((t) => [clock(t.at), ...t.cells]),
);

// Map.groupBy needs a newer TypeScript lib than the server targets.
function groupBy(events: Event[], key: (e: Event) => string) {
  const groups = new Map<string, Event[]>();
  for (const e of events) groups.set(key(e), [...(groups.get(key(e)) ?? []), e]);
  return groups;
}

const real = db.events.filter((e) => !smoke(e));
const byVisitor = groupBy(real, (e) => e.visitor);
console.log('\nReal visitors\n');
printTable(
  ['Visitor', 'Country', 'Visits', 'Reports', 'Report statuses', 'First seen', 'Last seen'],
  [...byVisitor].map(([visitor, events]) => {
    const reports = events.filter((e) => e.kind === 'report');
    return [
      short(visitor),
      events[0]!.country ?? '?',
      String(events.filter((e) => e.kind === 'visit').length),
      String(reports.length),
      reports.map((e) => e.status).join(', '),
      clock(events[0]!.at),
      clock(events.at(-1)!.at),
    ];
  }),
);

const byCountry = groupBy(real, (e) => e.country ?? '?');
console.log('\nReal visits by country\n');
printTable(
  ['Country', 'Visitors', 'Visits', 'Reports'],
  [...byCountry]
    .sort(([, a], [, b]) => b.length - a.length)
    .map(([country, events]) => [
      country,
      String(new Set(events.map((e) => e.visitor)).size),
      String(events.filter((e) => e.kind === 'visit').length),
      String(events.filter((e) => e.kind === 'report').length),
    ]),
);

const minutes = (from: string, to: string) =>
  `${Math.round((+new Date(to) - +new Date(from)) / 60_000)}m`;
console.log('\nEval runs (GitHub Eval workflow)\n');
printTable(
  [
    'Started\n(UTC)',
    'Took',
    'Run id',
    'Branch',
    'Commit',
    'Result',
    'Kind',
    'Injection cases\npassed',
    'Need expectations\nmet',
    'Failed\nneed runs',
    'Cost',
  ],
  evals
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((r) => [
      clock(r.createdAt),
      r.conclusion ? minutes(r.createdAt, r.updatedAt) : '',
      String(r.id),
      r.branch,
      r.commit,
      r.conclusion || 'running',
      // An injection-only run writes no need totals.
      r.cost === undefined ? '?' : r.expectationsMet ? 'full' : 'injection only',
      r.injectionPassed ?? '',
      r.expectationsMet ?? '',
      r.failedNeedRuns ?? '',
      r.cost === undefined ? '?' : money(r.cost),
    ]),
);

console.log('\nAI usage (production)\n');
printTable(
  ['Step', 'User', 'Calls', 'Tokens', 'Cost'],
  db.usage.map((u) => [
    u.source,
    u.signedIn ? 'signed-in' : 'anonymous',
    String(u.calls),
    String(u.tokens),
    money(u.cost),
  ]),
);
const aiCost = db.usage.reduce((sum, u) => sum + u.cost, 0);
const evalCost = evals.reduce((sum, r) => sum + (r.cost ?? 0), 0);

console.log(`
Smoke: ${db.events.filter(smoke).length} rows from ${builds.filter((b) => b.steps.some((s) => s.id === 'Smoke' && s.timing)).length} deploy smoke steps and ${live.length} Smoke live runs.
Deploys: ${builds.length}, failed ${builds.filter(failed).length}.
Signed-in: users ${db.signedIn.users}, reports ${db.signedIn.reports}, refreshes ${db.signedIn.refreshes}, new accounts ${db.accounts}.
Cost: AI ${money(aiCost)}, evals ${money(evalCost)}${evals.some((r) => r.cost === undefined) ? ' + ?' : ''}, total ${money(aiCost + evalCost)}.

Times are UTC (Israel is UTC+2). Visitor is the start of the day's IP hash: it tells visitors apart
within this day only. Country comes from the IP when the row was written; the IP is never stored.
Signed-in use and AI calls have no time of day, by design, so they are counts only.
Eval runs on your machine are not counted.`);
