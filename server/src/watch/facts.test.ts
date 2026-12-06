import { describe, expect, it } from 'vitest';
import { findChanges, inProposal, type PackageFacts } from './facts.js';

const now = new Date('2026-12-06T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();
const fetched = {
  npm: { source: 'npm', page: 'https://www.npmjs.com/package/axios', fetchedAt: now.toISOString() },
  vulnerabilities: {
    source: 'OSV',
    page: 'https://osv.dev/list?ecosystem=npm&q=axios',
    fetchedAt: now.toISOString(),
  },
};

function facts(overrides: Partial<PackageFacts> = {}): PackageFacts {
  return {
    name: 'axios',
    version: '0.21.1',
    vulnerabilities: [],
    deprecated: null,
    latestReleaseDate: daysAgo(10),
    fetchedAt: daysAgo(5),
    ...overrides,
  };
}

const vuln = (id: string, severity: string | null) => ({ id, severity });

describe('findChanges', () => {
  it('raises a new high, a new critical and a new vulnerability with no severity', () => {
    const current = facts({
      vulnerabilities: [vuln('GHSA-h', 'HIGH'), vuln('GHSA-c', 'CRITICAL'), vuln('MAL-1', null)],
    });

    const keys = findChanges(facts(), current, fetched, now).map((finding) => finding.key);

    expect(keys).toEqual(['GHSA-h', 'GHSA-c', 'MAL-1']);
  });

  it('raises no new moderate or low vulnerability', () => {
    const current = facts({
      vulnerabilities: [vuln('GHSA-m', 'MODERATE'), vuln('GHSA-l', 'LOW')],
    });

    expect(findChanges(facts(), current, fetched, now)).toEqual([]);
  });

  it('raises no vulnerability already in the snapshot', () => {
    const known = facts({ vulnerabilities: [vuln('GHSA-h', 'HIGH')] });

    expect(findChanges(known, known, fetched, now)).toEqual([]);
  });

  it('keeps the severity of a vulnerability that has none empty, never high', () => {
    const current = facts({ vulnerabilities: [vuln('MAL-1', null)] });

    const [finding] = findChanges(facts(), current, fetched, now);

    expect(finding!.facts.severity).toBeNull();
    expect(JSON.stringify(finding)).not.toMatch(/high/i);
  });

  it('raises a new deprecation of the recorded version', () => {
    const current = facts({ deprecated: 'Use axios 1' });

    expect(findChanges(facts(), current, fetched, now)).toEqual([
      expect.objectContaining({ kind: 'deprecation', key: 'deprecation', package: 'axios' }),
    ]);
  });

  it('raises no release for 366 days, but not for 364', () => {
    const before = facts({ latestReleaseDate: daysAgo(366), fetchedAt: daysAgo(30) });

    expect(findChanges(before, facts({ latestReleaseDate: daysAgo(366) }), fetched, now)).toEqual([
      expect.objectContaining({ kind: 'no_release', key: 'no_release' }),
    ]);
    expect(findChanges(before, facts({ latestReleaseDate: daysAgo(364) }), fetched, now)).toEqual(
      [],
    );
  });

  it('raises no release only when it went stale after the snapshot', () => {
    const staleAtSnapshot = facts({ latestReleaseDate: daysAgo(400), fetchedAt: daysAgo(5) });

    expect(
      findChanges(staleAtSnapshot, facts({ latestReleaseDate: daysAgo(400) }), fetched, now),
    ).toEqual([]);
  });

  it('raises everything it sees when there is no snapshot to compare with', () => {
    const current = facts({
      vulnerabilities: [vuln('GHSA-h', 'HIGH')],
      deprecated: 'Use axios 1',
      latestReleaseDate: daysAgo(400),
    });

    const kinds = findChanges(null, current, fetched, now).map((finding) => finding.kind);

    expect(kinds).toEqual(['vulnerability', 'deprecation', 'no_release']);
  });

  it('gives each finding its source and fetch date', () => {
    const current = facts({ vulnerabilities: [vuln('GHSA-h', 'HIGH')] });

    const [finding] = findChanges(facts(), current, fetched, now);

    expect(finding!.facts).toMatchObject({
      source: 'OSV',
      page: fetched.vulnerabilities.page,
      fetchedAt: now.toISOString(),
    });
  });
});

// Whether a pending proposal still has a finding, from the facts stored with the proposal.
describe('inProposal', () => {
  const finding = (kind: 'vulnerability' | 'deprecation' | 'no_release', key = kind) => ({
    package: 'axios',
    kind,
    key,
  });

  it('says the proposal no longer ranks a replaced package', () => {
    const proposal = [facts({ name: 'undici', version: '7.0.0' })];

    expect(inProposal(finding('vulnerability', 'GHSA-h'), proposal)).toEqual({
      version: null,
      stillHas: false,
    });
  });

  it('says the version it ranks still has a vulnerability OSV lists for it', () => {
    const proposal = [facts({ version: '1.22.0', vulnerabilities: [vuln('GHSA-h', 'HIGH')] })];

    expect(inProposal(finding('vulnerability', 'GHSA-h'), proposal)).toEqual({
      version: '1.22.0',
      stillHas: true,
    });
  });

  it('says the version it ranks does not have a vulnerability OSV does not list for it', () => {
    const proposal = [facts({ version: '1.22.0', vulnerabilities: [vuln('GHSA-other', 'HIGH')] })];

    expect(inProposal(finding('vulnerability', 'GHSA-h'), proposal)).toEqual({
      version: '1.22.0',
      stillHas: false,
    });
  });

  it('says whether the version it ranks is deprecated', () => {
    const deprecated = [facts({ version: '1.22.0', deprecated: 'Use fetch' })];
    const current = [facts({ version: '1.22.0' })];

    expect(inProposal(finding('deprecation'), deprecated).stillHas).toBe(true);
    expect(inProposal(finding('deprecation'), current).stillHas).toBe(false);
  });

  it('says whether the package still had no release for a year when the proposal was fetched', () => {
    const stale = [facts({ latestReleaseDate: daysAgo(400), fetchedAt: daysAgo(1) })];
    const released = [facts({ latestReleaseDate: daysAgo(10), fetchedAt: daysAgo(1) })];

    expect(inProposal(finding('no_release'), stale).stillHas).toBe(true);
    expect(inProposal(finding('no_release'), released).stillHas).toBe(false);
  });
});
