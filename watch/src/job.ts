import type { BaseLlm } from '@google/adk';
import { sql } from 'drizzle-orm';
import { db } from 'server/db/client.js';
import { type Flags, isOn } from 'server/features.js';
import { watchInvestigationAllowed } from 'server/limits.js';
import { log } from 'server/log.js';
import { findOwnedReport } from 'server/reports.js';
import { withSpan } from 'server/tracing.js';
import { setUsageReport, withUsageUser } from 'server/usage.js';
import { checkPackage, checkReport } from 'server/watch/check.js';
import type { Finding } from 'server/watch/facts.js';
import { findWatch, listFindings, listWatched, markInvestigated } from 'server/watch/store.js';
import { investigate, type WatchTool } from './investigate.js';
import { OpenRouterLlm } from './llm.js';

export interface RunOptions {
  flags: Flags;
  // Read once per report: the time of its check, and the deadline test before it.
  clock: () => Date;
  deadline: Date;
  // A new model per investigation (OpenRouterLlm in the job, a scripted one in tests).
  model: () => BaseLlm;
  // The read tools for one report's owner.
  runTool: (userId: string, reportId: string) => WatchTool;
}

// One daily run (agents plan, Part 5): every watched report whose owner `accounts` and `watch` are
// on for, checked longest ago first, until the deadline; the rest wait for the next run, which takes
// them first. A report with new findings is investigated when the limits allow. One report's
// failure is logged and the run goes on.
export async function runWatch(options: RunOptions) {
  const summary = {
    checked: 0,
    findings: 0,
    failed: 0,
    investigations: 0,
    proposals: 0,
    tokens: 0,
    cost: 0,
  };
  await withSpan('watch.run', {}, async (span) => {
    for (const watched of await listWatched()) {
      const login = watched.login ?? undefined;
      if (!isOn(options.flags.accounts, login) || !isOn(options.flags.watch, login)) continue;
      const now = options.clock();
      if (now >= options.deadline) break;
      try {
        await watchOne(watched, now, options, summary);
      } catch (error) {
        log(`watch report failed: ${watched.reportId}: ${(error as Error).name}`, 'ERROR');
      }
    }
    span.setAttributes({ 'watch.checked': summary.checked, 'watch.findings': summary.findings });
  });
  log(
    `watch run: ${summary.checked} reports checked, ${summary.findings} findings, ${summary.failed} failed checks, ${summary.investigations} investigations, ${summary.proposals} proposals, ${summary.tokens} agent tokens, $${summary.cost.toFixed(5)}`,
  );
  return summary;
}

async function watchOne(
  { reportId, userId }: { reportId: string; userId: string },
  now: Date,
  options: RunOptions,
  summary: Awaited<ReturnType<typeof runWatch>>,
) {
  const owned = (await findOwnedReport(reportId, userId))!;
  const watch = await findWatch(reportId, userId);
  const watched = { reportId, userId, version: owned.version, report: owned.report };
  const { raised, failed } = await checkReport(watched, watch, now);
  summary.checked++;
  summary.findings += raised.length;
  summary.failed += failed;

  const findings = await findingsToInvestigate(reportId, userId, watch?.investigatedAt ?? null);
  if (findings.length === 0) return;
  if (!(await watchInvestigationAllowed(userId, watch?.investigatedAt ?? null, now))) return;

  await markInvestigated(reportId, userId, now);
  summary.investigations++;
  const model = options.model();
  const { outcome } = await withUsageUser(userId, () => {
    setUsageReport(reportId);
    return withSpan(
      'watch.investigation',
      { 'report.id': reportId },
      async (span) => {
        const result = await investigate(
          { ...watched, findings },
          { model, runTool: options.runTool(userId, reportId) },
        );
        span.setAttribute('watch.outcome', result.outcome);
        return result;
      },
      { root: true },
    );
  });
  if (outcome === 'proposed') summary.proposals++;
  if (model instanceof OpenRouterLlm) {
    summary.tokens += model.tokens;
    summary.cost += model.cost;
  }
  log(`watch investigation: ${reportId}: ${outcome}`);
}

// New findings not yet investigated: raised since the last investigation, and not found by the
// first check of a report saved before the watch. The evals pick them the same way.
export async function findingsToInvestigate(
  reportId: string,
  userId: string,
  investigatedAt: Date | null,
): Promise<Finding[]> {
  const since = investigatedAt?.getTime() ?? 0;
  return (await listFindings(reportId, userId))
    .filter((f) => f.status === 'open' && !f.alreadyThere && f.createdAt.getTime() > since)
    .map((f) => ({
      package: f.package,
      version: f.version,
      kind: f.kind as Finding['kind'],
      key: f.key,
      facts: f.facts,
    }));
}

const SECRETS = ['DATABASE_URL', 'OPENROUTER_API_KEY', 'GITHUB_TOKEN'];
// An old version with known vulnerabilities, so OSV has data to answer with.
const CHECK_PACKAGE = { name: 'axios', version: '0.21.1' };

// --check, run by each deploy before promotion: the secrets are set, the database answers, ADK
// loads, and npm and OSV answer for one fixed package. No AI call and no write.
export async function runCheck() {
  const missing = SECRETS.filter((name) => !process.env[name]);
  if (missing.length > 0) throw new Error(`Missing settings: ${missing.join(', ')}`);
  await db().execute(sql`select 1`);
  new OpenRouterLlm();
  await checkPackage(CHECK_PACKAGE.name, CHECK_PACKAGE.version, new Date());
  log('watch check: ok');
}
