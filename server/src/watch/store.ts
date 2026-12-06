import { and, eq, gt, lte, sql } from 'drizzle-orm';
import { type Report, REPORT_SCHEMA_VERSION } from 'shared';
import { db } from '../db/client.js';
import { reports, reportWatch, user, watchFindings, watchProposals } from '../db/schema.js';
import type { FindingFacts, PackageFacts } from './facts.js';

// The watch's rows (agents plan, Part 5). Every function takes the owner's user id: reads filter on
// it and writes store it, so one user's id never reaches another's rows. Callers check ownership of
// the report first.

export interface NewFinding {
  package: string;
  version: string;
  kind: 'vulnerability' | 'deprecation' | 'no_release';
  key: string;
  facts: FindingFacts;
  alreadyThere: boolean;
}

// The user's watched reports and those with a pending proposal, for the reports list.
export async function watchMarks(userId: string) {
  const [watched, proposals] = await Promise.all([
    db()
      .select({ id: reportWatch.report_id })
      .from(reportWatch)
      .where(and(eq(reportWatch.user_id, userId), eq(reportWatch.enabled, true))),
    db()
      .select({ id: watchProposals.report_id })
      .from(watchProposals)
      .where(eq(watchProposals.user_id, userId)),
  ]);
  return {
    watched: new Set(watched.map((row) => row.id)),
    proposals: new Set(proposals.map((row) => row.id)),
  };
}

// The job's work list: every unexpired report with the watch switched on, with its owner's login
// for the flags, the ones checked longest ago (or never) first.
export async function listWatched() {
  return db()
    .select({
      reportId: reportWatch.report_id,
      userId: reportWatch.user_id,
      login: user.githubLogin,
      checkedAt: reportWatch.checked_at,
    })
    .from(reportWatch)
    .innerJoin(reports, eq(reports.id, reportWatch.report_id))
    .innerJoin(user, eq(user.id, reportWatch.user_id))
    .where(and(eq(reportWatch.enabled, true), gt(reports.expires_at, sql`now()`)))
    .orderBy(sql`${reportWatch.checked_at} asc nulls first`);
}

export async function markInvestigated(reportId: string, userId: string, at: Date) {
  await db()
    .update(reportWatch)
    .set({ investigated_at: at })
    .where(and(eq(reportWatch.report_id, reportId), eq(reportWatch.user_id, userId)));
}

export async function findWatch(reportId: string, userId: string) {
  const [row] = await db()
    .select({
      enabled: reportWatch.enabled,
      snapshot: reportWatch.snapshot,
      snapshotVersion: reportWatch.snapshot_version,
      checkedAt: reportWatch.checked_at,
      investigatedAt: reportWatch.investigated_at,
    })
    .from(reportWatch)
    .where(and(eq(reportWatch.report_id, reportId), eq(reportWatch.user_id, userId)));
  return row ?? null;
}

export async function setWatch(reportId: string, userId: string, enabled: boolean) {
  await db()
    .insert(reportWatch)
    .values({ report_id: reportId, user_id: userId, enabled })
    .onConflictDoUpdate({ target: reportWatch.report_id, set: { enabled } });
}

export async function saveSnapshot(
  reportId: string,
  userId: string,
  version: number,
  snapshot: PackageFacts[],
) {
  await db()
    .insert(reportWatch)
    .values({ report_id: reportId, user_id: userId, snapshot, snapshot_version: version })
    .onConflictDoUpdate({
      target: reportWatch.report_id,
      set: { snapshot, snapshot_version: version },
    });
}

// Returns only the findings not raised before: one already stored, open or dismissed, is skipped.
// `at` is the run's own clock, the one its investigation is marked with, so a finding is never
// newer than the investigation that covered it.
export async function raiseFindings(
  reportId: string,
  userId: string,
  findings: NewFinding[],
  at: Date,
) {
  if (findings.length === 0) return [];
  return db()
    .insert(watchFindings)
    .values(
      findings.map((finding) => ({
        report_id: reportId,
        user_id: userId,
        package: finding.package,
        version: finding.version,
        kind: finding.kind,
        key: finding.key,
        facts: finding.facts,
        already_there: finding.alreadyThere,
        created_at: at,
      })),
    )
    .onConflictDoNothing()
    .returning({
      id: watchFindings.id,
      package: watchFindings.package,
      kind: watchFindings.kind,
      key: watchFindings.key,
      alreadyThere: watchFindings.already_there,
    });
}

export async function markChecked(reportId: string, userId: string, at: Date) {
  await db()
    .update(reportWatch)
    .set({ checked_at: at })
    .where(and(eq(reportWatch.report_id, reportId), eq(reportWatch.user_id, userId)));
}

export async function listFindings(reportId: string, userId: string) {
  return db()
    .select({
      id: watchFindings.id,
      package: watchFindings.package,
      version: watchFindings.version,
      kind: watchFindings.kind,
      key: watchFindings.key,
      facts: watchFindings.facts,
      alreadyThere: watchFindings.already_there,
      status: watchFindings.status,
      createdAt: watchFindings.created_at,
    })
    .from(watchFindings)
    .where(and(eq(watchFindings.report_id, reportId), eq(watchFindings.user_id, userId)))
    .orderBy(watchFindings.id);
}

// A proposal's findings: those raised before it was made. A later run's finding stays open.
export async function dismissFindings(reportId: string, userId: string, proposedAt: Date) {
  await db()
    .update(watchFindings)
    .set({ status: 'dismissed' })
    .where(
      and(
        eq(watchFindings.report_id, reportId),
        eq(watchFindings.user_id, userId),
        eq(watchFindings.status, 'open'),
        lte(watchFindings.created_at, proposedAt),
      ),
    );
}

// A new version is the new baseline: its open findings are no longer pending.
export async function closeFindings(reportId: string, userId: string) {
  await db()
    .update(watchFindings)
    .set({ status: 'closed' })
    .where(
      and(
        eq(watchFindings.report_id, reportId),
        eq(watchFindings.user_id, userId),
        eq(watchFindings.status, 'open'),
      ),
    );
}

// At most one per report: a newer proposal replaces the pending one.
export async function saveProposal(
  reportId: string,
  userId: string,
  baseVersion: number,
  report: Report,
  snapshot: PackageFacts[],
) {
  const values = {
    base_version: baseVersion,
    report,
    schema_version: REPORT_SCHEMA_VERSION,
    snapshot,
    created_at: sql`now()`,
  };
  await db()
    .insert(watchProposals)
    .values({ report_id: reportId, user_id: userId, ...values })
    .onConflictDoUpdate({ target: watchProposals.report_id, set: values });
}

export async function findProposal(reportId: string, userId: string) {
  const [row] = await db()
    .select({
      baseVersion: watchProposals.base_version,
      report: watchProposals.report,
      snapshot: watchProposals.snapshot,
      createdAt: watchProposals.created_at,
    })
    .from(watchProposals)
    .where(and(eq(watchProposals.report_id, reportId), eq(watchProposals.user_id, userId)));
  return row ?? null;
}

export async function deleteProposal(reportId: string, userId: string) {
  await db()
    .delete(watchProposals)
    .where(and(eq(watchProposals.report_id, reportId), eq(watchProposals.user_id, userId)));
}
