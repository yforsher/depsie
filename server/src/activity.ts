// `pnpm activity [--days <n>]`: production activity per UTC day, with the deploy smoke tests split
// out, signed-in use, deploys, and the GitHub Eval workflow runs and their AI cost. Needs gcloud
// and gh signed in.
import { parseArgs } from 'node:util';
import {
  dayOf,
  evalRuns,
  failed,
  isSmoke,
  listBuilds,
  money,
  printTable,
  smokeLiveRuns,
  smokeWindows,
} from './activityShared.js';
import { productionSql } from './productionDb.js';

const { values } = parseArgs({
  options: { days: { type: 'string', default: '7' }, help: { type: 'boolean' } },
});
if (values.help) {
  console.log(`Usage: pnpm activity [--days <n>]

Production activity per UTC day: visits, reports and errors, signed-in use, AI and eval cost,
deploys. --days is how many days back, today included (default 7).
For one day in detail: pnpm day --at <YYYY-MM-DD>`);
  process.exit(0);
}
const days = Number(values.days);
if (!(Number.isInteger(days) && days > 0)) {
  throw new Error(`--days must be a whole number above 0, not ${values.days}`);
}
const today = dayOf(new Date());
const firstDay = dayOf(new Date(Date.now() - (days - 1) * 86_400_000));
const allDays = Array.from({ length: days }, (_, i) =>
  dayOf(new Date(Date.parse(firstDay) + i * 86_400_000)),
);
const range = { from: firstDay, to: today };

type Event = {
  at: Date;
  kind: string;
  visitor: string;
  country: string | null;
  status: number | null;
};
type Usage = { day: string; reports: number; cost: number; users: number };
type SignedIn = { day: string; reports: number; refreshes: number };
type Accounts = { day: string; accounts: number };

// Signed-in numbers come from ai_usage and the user table, never joined to events.
async function production() {
  const sql = await productionSql();
  const results = await Promise.all([
    sql`select at, kind, visitor, country, status from events where at >= ${firstDay}::date`,
    sql`
      select day::text as day,
             count(*) filter (where source = 'query_expansion')::int as reports,
             sum(cost)::float as cost,
             count(distinct user_id)::int as users
      from ai_usage where day >= ${firstDay}::date group by day
    `,
    // From ai_usage, which keeps a deleted report's rows: every report and refresh makes one
    // query_expansion call, so a report id's first call is the report and each later one a
    // refresh. Numbered over all days, so a refresh of an older report is not taken for a report.
    sql`
      select day::text as day,
             count(*) filter (where n = 1)::int as reports,
             count(*) filter (where n > 1)::int as refreshes
      from (
        select day, row_number() over (partition by report_id order by id) as n
        from ai_usage
        where source = 'query_expansion' and user_id is not null and report_id is not null
      ) calls
      where day >= ${firstDay}::date group by day
    `,
    sql`
      select created_at::date::text as day, count(*)::int as accounts
      from "user" where created_at >= ${firstDay}::date group by 1
    `,
  ]);
  return {
    events: results[0] as Event[],
    usage: results[1] as Usage[],
    signedIn: results[2] as SignedIn[],
    accounts: results[3] as Accounts[],
  };
}

const [db, builds, live, evals] = await Promise.all([
  production(),
  listBuilds(range),
  smokeLiveRuns(range),
  evalRuns(range),
]);
const windows = smokeWindows(builds, live);

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

const perDay = allDays.map((day) => {
  const todays = db.events.filter((e) => dayOf(e.at) === day);
  const real = todays.filter((e) => !isSmoke(windows, e));
  const smoke = todays.filter((e) => isSmoke(windows, e));
  const visits = real.filter((e) => e.kind === 'visit');
  const reports = real.filter((e) => e.kind === 'report');
  const withStatus = (s: number) => reports.filter((e) => e.status === s).length;
  const otherErrors = reports.filter((e) => ![200, 400, 429, 502].includes(e.status!)).length;
  const ai = db.usage.find((u) => u.day === day) ?? { reports: 0, cost: 0, users: 0 };
  const signedIn = db.signedIn.find((s) => s.day === day) ?? { reports: 0, refreshes: 0 };
  const dayEvals = evals.filter((e) => e.day === day);
  const dayBuilds = builds.filter((b) => dayOf(b.createTime) === day);
  return {
    day,
    visits: visits.length,
    visitors: new Set(visits.map((e) => e.visitor)).size,
    reporters: new Set(reports.map((e) => e.visitor)).size,
    reports: reports.length,
    errors: [withStatus(400), withStatus(429), withStatus(502), otherErrors],
    users: ai.users,
    userReports: signedIn.reports,
    refreshes: signedIn.refreshes,
    accounts: db.accounts.find((a) => a.day === day)?.accounts ?? 0,
    smokeVisits: smoke.filter((e) => e.kind === 'visit').length,
    smokeReports: smoke.filter((e) => e.kind === 'report').length,
    aiReports: ai.reports,
    aiCost: ai.cost,
    evalRuns: dayEvals.length,
    evalCost: sum(dayEvals.map((e) => e.cost ?? 0)),
    evalUnknown: dayEvals.some((e) => e.cost === undefined),
    deploys: dayBuilds.length,
    failedDeploys: dayBuilds.filter(failed).length,
  };
});
type Day = (typeof perDay)[number];
const total = (pick: (d: Day) => number) => sum(perDay.map(pick));

const errors = (e: number[]) => e.join('/');
console.log('Use\n');
printTable(
  [
    'Day\n(UTC)',
    'Real visits\n(visitors)',
    'Visitors\nwho reported',
    'Real\nreports',
    'Errors\n400/429/502/other',
    'Signed-in\nusers',
    'Signed-in\nreports',
    'Refreshes',
    'New\naccounts',
    'Smoke\nvisits',
    'Smoke\nreports',
  ],
  [
    ...perDay.map((d) => [
      d.day,
      `${d.visits} (${d.visitors})`,
      String(d.reporters),
      String(d.reports),
      errors(d.errors),
      String(d.users),
      String(d.userReports),
      String(d.refreshes),
      String(d.accounts),
      String(d.smokeVisits),
      String(d.smokeReports),
    ]),
    [
      'Total',
      String(total((d) => d.visits)),
      '',
      String(total((d) => d.reports)),
      errors([0, 1, 2, 3].map((i) => total((d) => d.errors[i]!))),
      '',
      String(total((d) => d.userReports)),
      String(total((d) => d.refreshes)),
      String(total((d) => d.accounts)),
      String(total((d) => d.smokeVisits)),
      String(total((d) => d.smokeReports)),
    ],
  ],
);

const unknown = (d: { evalUnknown: boolean }) => (d.evalUnknown ? ' + ?' : '');
const anyUnknown = { evalUnknown: perDay.some((d) => d.evalUnknown) };
console.log('\nCost and deploys\n');
printTable(
  [
    'Day\n(UTC)',
    'AI\nreports',
    'AI\ncost',
    'Eval\nruns',
    'Eval\ncost',
    'Total\ncost',
    'Deploys\n(failed)',
  ],
  [
    ...perDay.map((d) => [
      d.day,
      String(d.aiReports),
      money(d.aiCost),
      String(d.evalRuns),
      money(d.evalCost) + unknown(d),
      money(d.aiCost + d.evalCost) + unknown(d),
      `${d.deploys} (${d.failedDeploys})`,
    ]),
    [
      'Total',
      String(total((d) => d.aiReports)),
      money(total((d) => d.aiCost)),
      String(total((d) => d.evalRuns)),
      money(total((d) => d.evalCost)) + unknown(anyUnknown),
      money(total((d) => d.aiCost + d.evalCost)) + unknown(anyUnknown),
      `${total((d) => d.deploys)} (${total((d) => d.failedDeploys)})`,
    ],
  ],
);

console.log(`
Visitors are counted per day: the same person on two days counts twice. "Visitors who reported"
are real visitors with at least one report request that day, failed ones included.
Signed-in users ran at least one report or refresh that day. Signed-in reports and refreshes are
counted from ai_usage, failed ones and later deleted reports included. New accounts count only
accounts that still exist.
AI columns are production only (ai_usage), which started on 2026-11-16: before that day AI
reports show 0, so compare them with real plus smoke reports from that day on.
Eval cost is the GitHub Eval workflow only; pnpm eval runs on your machine are not counted.
"?" marks an eval run with no results artifact.
A failed deploy ended in any state but success, a failed smoke test included.`);
