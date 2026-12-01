// `pnpm users`: the signed-in users in production, oldest account first. Needs gcloud signed in.
import { productionSql } from './productionDb.js';

type User = {
  login: string | null;
  name: string;
  first: Date;
  last: Date;
  reports: number;
  lastActive: string | null;
};

const sql = await productionSql();
// Last sign-in is updated_at: auth.ts rewrites the user row at every sign-in
// (overrideUserInfoOnSignIn), and it stays after sign-out deletes the session.
const users = (await sql`
  select u.github_login as login, u.name, u.created_at as first, u.updated_at as last,
         (select count(*)::int from reports r where r.user_id = u.id and r.expires_at > now())
           as reports,
         (select max(a.day)::text from ai_usage a where a.user_id = u.id) as "lastActive"
  from "user" u order by u.created_at
`) as User[];

const time = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ');
const header = [
  'GitHub login',
  'Name',
  'First sign-in (UTC)',
  'Last sign-in (UTC)',
  'Saved reports',
  'Last report (UTC day)',
];
const rows = users.map((u) => [
  u.login ?? '',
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
