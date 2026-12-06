import type { Report } from 'shared';
import { resolveLatest } from '../candidates.js';
import { fetchNpm, fetchVulnerabilities, pages } from '../sources.js';
import {
  type Fetched,
  type Finding,
  findChanges,
  type PackageFacts,
  raisedSeverity,
} from './facts.js';
import { type findWatch, markChecked, raiseFindings, saveSnapshot } from './store.js';

export interface WatchedReport {
  reportId: string;
  userId: string;
  // The latest version and its report.
  version: number;
  report: Report;
}

type Watch = Awaited<ReturnType<typeof findWatch>>;

// The daily check of one watched report (agents plan, Part 5): npm and OSV for each ranked package
// at the version the report recorded, compared with the snapshot. No AI call. A package whose call
// fails is skipped for the day, so a failure never reads as a change. Returns the findings raised
// for the first time.
export async function checkReport(watched: WatchedReport, watch: Watch, now: Date) {
  const { reportId, userId, version, report } = watched;
  // A snapshot of an older version (saved while the flag was off) is no baseline for this one.
  const snapshot = watch?.snapshotVersion === version ? watch.snapshot : null;
  const current: PackageFacts[] = [];
  const findings: (Finding & { alreadyThere: boolean })[] = [];
  let failed = 0;
  for (const { name, version: recorded } of report.ranking) {
    const checked = await checkPackage(name, recorded, now).catch(() => undefined);
    if (!checked) {
      failed++;
      continue;
    }
    current.push(checked.facts);
    const previous = snapshot?.find((f) => f.name === name && f.version === recorded) ?? null;
    for (const finding of findChanges(previous, checked.facts, checked.fetched, now)) {
      // OSV's summary tells one advisory from another; it stays out of the snapshot.
      const summary = finding.kind === 'vulnerability' && checked.summaries.get(finding.key);
      if (summary) finding.facts.summary = summary;
      findings.push({ ...finding, alreadyThere: previous === null });
    }
  }
  for (const finding of findings) {
    const recorded = current.find((f) => f.name === finding.package)!;
    await addLatest(finding, recorded, now).catch(() => undefined);
  }
  // A package the snapshot lacks (its call failed when the snapshot was made) gets its baseline
  // now, so its later findings are new.
  const missing = current.filter(
    (f) => !snapshot?.some((s) => s.name === f.name && s.version === f.version),
  );
  if (missing.length > 0)
    await saveSnapshot(reportId, userId, version, [...(snapshot ?? []), ...missing]);
  const raised = await raiseFindings(reportId, userId, findings, now);
  await markChecked(reportId, userId, now);
  return { raised, failed };
}

// Also the job's --check of its setup, on one fixed package.
export async function checkPackage(name: string, version: string, now: Date) {
  const [npm, vulnerabilities] = await Promise.all([
    fetchNpm(name, version, now),
    fetchVulnerabilities(name, version),
  ]);
  const fetchedAt = now.toISOString();
  const facts: PackageFacts = {
    name,
    version,
    vulnerabilities: vulnerabilities.map(({ id, severity }) => ({ id, severity })),
    deprecated: npm.deprecated,
    latestReleaseDate: npm.latestReleaseDate,
    fetchedAt,
  };
  const fetched: { npm: Fetched; vulnerabilities: Fetched } = {
    npm: { source: 'npm', page: pages.npm(name, version), fetchedAt },
    vulnerabilities: { source: 'OSV', page: pages.osv(name), fetchedAt },
  };
  const summaries = new Map(vulnerabilities.map(({ id, summary }) => [id, summary]));
  return { facts, fetched, summaries };
}

// Whether the package's latest version still has a vulnerability or deprecation, from fetched
// data, and for a vulnerability how many the latest version adds by the watch's own rule. Left out
// when the lookup fails: the finding still stands.
async function addLatest(finding: Finding, recorded: PackageFacts, now: Date) {
  if (finding.kind === 'no_release') return;
  const latest = await resolveLatest(finding.package);
  if (!latest) return;
  if (finding.kind === 'deprecation') {
    const stillHas =
      latest.version === finding.version ||
      (await fetchNpm(finding.package, latest.version, now)).deprecated !== null;
    finding.facts.latest = { version: latest.version, stillHas };
    return;
  }
  const vulnerabilities =
    latest.version === finding.version
      ? recorded.vulnerabilities
      : await fetchVulnerabilities(finding.package, latest.version);
  const known = new Set(recorded.vulnerabilities.map((v) => v.id));
  finding.facts.latest = {
    version: latest.version,
    stillHas: vulnerabilities.some((v) => v.id === finding.key),
    added: vulnerabilities.filter((v) => !known.has(v.id) && raisedSeverity(v.severity)).length,
  };
}
