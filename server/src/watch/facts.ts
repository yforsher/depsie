import type { FindingInProposal, Report, WatchFindingFacts } from 'shared';
import type { PackageData } from '../packageData.js';
import type { NewFinding } from './store.js';

// The facts the watch keeps per ranked package (agents plan, Part 5): its snapshot, and what a
// later check compares with it.
export interface PackageFacts {
  name: string;
  version: string;
  vulnerabilities: { id: string; severity: string | null }[];
  deprecated: string | null;
  latestReleaseDate: string | null;
  // When npm was fetched, so a later check can tell whether the package went without a release
  // after the snapshot or already had.
  fetchedAt: string;
}

// The watched facts of one fetched package, or null when npm or OSV failed: a package that could not
// be checked is left out rather than recorded as having no vulnerability.
export function watchFacts(pkg: PackageData): PackageFacts | null {
  const { npm, vulnerabilities } = pkg;
  if (!('data' in npm) || !('data' in vulnerabilities)) return null;
  return {
    name: pkg.name,
    version: pkg.version,
    vulnerabilities: vulnerabilities.data.known.map(({ id, severity }) => ({ id, severity })),
    deprecated: npm.data.deprecated,
    latestReleaseDate: npm.data.latestReleaseDate,
    fetchedAt: npm.fetchedAt,
  };
}

// The snapshot of a report: the facts of its ranked packages, from the data fetched for it.
export function snapshotOf(report: Report, packages: PackageData[]): PackageFacts[] {
  return report.ranking.flatMap((entry) => {
    const pkg = packages.find((p) => p.name === entry.name);
    const facts = pkg && watchFacts(pkg);
    return facts ? [facts] : [];
  });
}

// Where a group of facts was fetched: shown with every finding.
export interface Fetched {
  source: string;
  page: string;
  fetchedAt: string;
}

// The fetched facts a finding shows. A vulnerability's severity is OSV's, or null when OSV gives
// none: such an entry is raised like a high one but never called high.
export type FindingFacts = WatchFindingFacts;

export type Finding = Omit<NewFinding, 'alreadyThere'>;

const NO_RELEASE_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;
// Malicious package entries (MAL- ids) often have no severity; missing one is worse than a false
// alarm (decided 2026-12-06).
export const raisedSeverity = (severity: string | null) =>
  severity === null || ['HIGH', 'CRITICAL'].includes(severity.toUpperCase());

function staleAt(facts: PackageFacts, at: Date) {
  if (!facts.latestReleaseDate) return false;
  return at.getTime() - Date.parse(facts.latestReleaseDate) > NO_RELEASE_DAYS * DAY_MS;
}

// Whether a pending proposal still has a finding, from the facts stored with the proposal: decided
// here from fetched facts, never by the model.
export function inProposal(
  finding: Pick<Finding, 'package' | 'kind' | 'key'>,
  proposal: PackageFacts[],
): FindingInProposal {
  const ranked = proposal.find((facts) => facts.name === finding.package);
  if (!ranked) return { version: null, stillHas: false };
  const stillHas =
    finding.kind === 'vulnerability'
      ? ranked.vulnerabilities.some((v) => v.id === finding.key)
      : finding.kind === 'deprecation'
        ? ranked.deprecated !== null
        : staleAt(ranked, new Date(ranked.fetchedAt));
  return { version: ranked.version, stillHas };
}

// What changed for one package since its snapshot. With no snapshot (null), everything current
// counts, for the first check of an older report.
export function findChanges(
  previous: PackageFacts | null,
  current: PackageFacts,
  fetched: { npm: Fetched; vulnerabilities: Fetched },
  now: Date,
): Finding[] {
  const finding = (kind: Finding['kind'], key: string, facts: FindingFacts): Finding => ({
    package: current.name,
    version: current.version,
    kind,
    key,
    facts,
  });
  const known = new Set(previous?.vulnerabilities.map((v) => v.id));
  const findings = current.vulnerabilities
    .filter((v) => !known.has(v.id) && raisedSeverity(v.severity))
    .map((v) =>
      finding('vulnerability', v.id, { ...fetched.vulnerabilities, severity: v.severity }),
    );
  if (current.deprecated && !previous?.deprecated) {
    findings.push(
      finding('deprecation', 'deprecation', { ...fetched.npm, deprecated: current.deprecated }),
    );
  }
  const wasStale = previous ? staleAt(previous, new Date(previous.fetchedAt)) : false;
  if (staleAt(current, now) && !wasStale) {
    findings.push(
      finding('no_release', 'no_release', {
        ...fetched.npm,
        latestReleaseDate: current.latestReleaseDate!,
      }),
    );
  }
  return findings;
}
