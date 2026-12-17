// `pnpm users`: the signed-in users in production, oldest account first. Needs gcloud signed in.
import { productionSql } from './productionDb.js';
import { USERS_QUERY } from './usersQuery.js';

type User = {
  github: string | null;
  gitlab: string | null;
  name: string;
  first: Date;
  last: Date;
  reports: number;
  lastActive: string | null;
};

const sql = await productionSql();
const users = (await sql.query(USERS_QUERY)) as User[];

const time = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ');
const header = [
  'GitHub login',
  'GitLab login',
  'Name',
  'First sign-in (UTC)',
  'Last sign-in (UTC)',
  'Saved reports',
  'Last report (UTC day)',
];
const rows = users.map((u) => [
  u.github ?? '',
  u.gitlab ?? '',
  u.name,
  time(u.first),
  time(u.last),
  String(u.reports),
  u.lastActive ?? '',
]);
const all = [header, ...rows];
const widths = header.map((_, i) => Math.max(...all.map((cells) => cells[i]!.length)));
const line = (cells: string[]) => `| ${cells.map((c, i) => c.padEnd(widths[i]!)).join(' | ')} |`;
console.log([line(header), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n'));
console.log(`
Users: ${users.length}. Saved reports are the unexpired ones. Last report is the last day the user
ran a report or refresh.`);
