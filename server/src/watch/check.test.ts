import { sql } from 'drizzle-orm';
import type { Report } from 'shared';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { db, openDatabase } from '../db/client.js';
import { saveReport } from '../reports.js';
import { setRunCache } from '../sources.js';
import { signedInUser } from '../testUsers.js';
import { checkReport } from './check.js';
import type { PackageFacts } from './facts.js';
import { findWatch, listFindings, saveSnapshot } from './store.js';

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'memory');
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-that-is-long-enough-0123456789');
  vi.stubEnv('GITHUB_CLIENT_ID', 'client-id');
  vi.stubEnv('GITHUB_CLIENT_SECRET', 'client-secret');
  await openDatabase();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  setRunCache(undefined);
  await db().execute(sql`delete from reports`);
  await db().execute(sql`delete from "user"`);
});

const now = new Date('2026-12-06T12:00:00Z');
const RECENT = '2026-11-01T00:00:00.000Z';

interface Registry {
  // Per version: when it was released and its deprecation message, if any.
  versions: Record<string, { released: string; deprecated?: string }>;
  latest: string;
  // OSV answer per version.
  vulns: Record<string, { id: string; severity: string | null; summary?: string }[]>;
}

// npm and OSV for one package, axios, as the check calls them.
function stubRegistry(registry: Registry, fail: { osv?: boolean; osvVersion?: string } = {}) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === 'https://api.osv.dev/v1/query') {
      if (fail.osv) return new Response('unavailable', { status: 503 });
      const { version } = JSON.parse(String(init!.body)) as { version: string };
      if (version === fail.osvVersion) return new Response('unavailable', { status: 503 });
      const vulns = (registry.vulns[version] ?? []).map((v) => ({
        id: v.id,
        summary: v.summary,
        database_specific: v.severity ? { severity: v.severity } : {},
      }));
      return Response.json({ vulns });
    }
    if (url === 'https://registry.npmjs.org/axios/latest') {
      return Response.json({ name: 'axios', version: registry.latest });
    }
    if (url === 'https://registry.npmjs.org/axios') {
      const versions = Object.fromEntries(
        Object.entries(registry.versions).map(([v, { deprecated }]) => [v, { deprecated }]),
      );
      const time = Object.fromEntries(
        Object.entries(registry.versions).map(([v, { released }]) => [v, released]),
      );
      return Response.json({ versions, time: { created: '2014-08-29T00:00:00.000Z', ...time } });
    }
    return new Response('not found', { status: 404 });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const report = {
  need: 'make http requests',
  ranking: [{ rank: 1, name: 'axios', version: '0.21.1' }],
} as unknown as Report;

async function watchedReport(snapshot: PackageFacts[] | null) {
  const alice = await signedInUser('alice');
  const id = crypto.randomUUID();
  await saveReport(id, alice.id, { need: report.need, framework: 'Node' }, report);
  if (snapshot) await saveSnapshot(id, alice.id, 1, snapshot);
  return { reportId: id, userId: alice.id, version: 1, report };
}

const facts = (vulnerabilities: PackageFacts['vulnerabilities']): PackageFacts => ({
  name: 'axios',
  version: '0.21.1',
  vulnerabilities,
  deprecated: null,
  latestReleaseDate: RECENT,
  fetchedAt: '2026-11-20T00:00:00.000Z',
});

const unchanged: Registry = {
  versions: { '0.21.1': { released: '2021-01-01T00:00:00.000Z' }, '1.7.0': { released: RECENT } },
  latest: '1.7.0',
  vulns: { '0.21.1': [{ id: 'GHSA-old', severity: 'HIGH' }] },
};

describe('checkReport', () => {
  it("keeps OSV's summary in a vulnerability finding, and none when OSV gives none", async () => {
    stubRegistry({
      ...unchanged,
      vulns: {
        '0.21.1': [
          { id: 'GHSA-old', severity: 'HIGH' },
          { id: 'GHSA-new', severity: 'HIGH', summary: 'Server-side request forgery in axios' },
          { id: 'GHSA-bare', severity: 'CRITICAL', summary: '' },
        ],
      },
    });
    const watched = await watchedReport([facts([{ id: 'GHSA-old', severity: 'HIGH' }])]);

    await checkReport(watched, await findWatch(watched.reportId, watched.userId), now);

    const stored = await listFindings(watched.reportId, watched.userId);
    const byKey = new Map(stored.map((f) => [f.key, f.facts]));
    expect(byKey.get('GHSA-new')!.summary).toBe('Server-side request forgery in axios');
    expect(byKey.get('GHSA-bare')).not.toHaveProperty('summary');
  });

  it('raises nothing and makes no AI call when nothing changed', async () => {
    const fetch = stubRegistry(unchanged);
    const watched = await watchedReport([facts([{ id: 'GHSA-old', severity: 'HIGH' }])]);

    const result = await checkReport(
      watched,
      await findWatch(watched.reportId, watched.userId),
      now,
    );

    expect(result).toEqual({ raised: [], failed: 0 });
    expect(fetch.mock.calls.some(([url]) => url.includes('openrouter'))).toBe(false);
    expect(await listFindings(watched.reportId, watched.userId)).toEqual([]);
  });

  it('checks the recorded version even when a newer one exists, and says the latest is clear', async () => {
    const fetch = stubRegistry({
      ...unchanged,
      vulns: {
        '0.21.1': [
          { id: 'GHSA-old', severity: 'HIGH' },
          { id: 'GHSA-new', severity: 'HIGH' },
        ],
      },
    });
    const watched = await watchedReport([facts([{ id: 'GHSA-old', severity: 'HIGH' }])]);

    const { raised } = await checkReport(
      watched,
      await findWatch(watched.reportId, watched.userId),
      now,
    );

    const osvVersions = fetch.mock.calls
      .filter(([url]) => url.includes('osv'))
      .map(([, init]) => JSON.parse(String(init!.body)).version);
    expect(osvVersions[0]).toBe('0.21.1');
    expect(raised).toEqual([expect.objectContaining({ key: 'GHSA-new', alreadyThere: false })]);
    const [finding] = await listFindings(watched.reportId, watched.userId);
    expect(finding!.facts).toMatchObject({ latest: { version: '1.7.0', stillHas: false } });
  });

  // Counted with the watch's own rule: high, critical or no severity, and not in the recorded version.
  it('counts the high, critical or severity-less vulnerabilities the latest version adds', async () => {
    stubRegistry({
      ...unchanged,
      vulns: {
        '0.21.1': [
          { id: 'GHSA-old', severity: 'HIGH' },
          { id: 'GHSA-new', severity: 'HIGH' },
          { id: 'GHSA-shared', severity: 'HIGH' },
        ],
        '1.7.0': [
          { id: 'GHSA-shared', severity: 'HIGH' },
          { id: 'GHSA-added', severity: 'CRITICAL' },
          { id: 'MAL-added', severity: null },
          { id: 'GHSA-moderate', severity: 'MODERATE' },
        ],
      },
    });
    const watched = await watchedReport([
      facts([
        { id: 'GHSA-old', severity: 'HIGH' },
        { id: 'GHSA-shared', severity: 'HIGH' },
      ]),
    ]);

    await checkReport(watched, await findWatch(watched.reportId, watched.userId), now);

    const [finding] = await listFindings(watched.reportId, watched.userId);
    expect(finding!.facts).toMatchObject({
      latest: { version: '1.7.0', stillHas: false, added: 2 },
    });
  });

  it('fetches a package version once for every report of the run', async () => {
    const fetch = stubRegistry(unchanged);
    setRunCache(new Map());
    for (let i = 0; i < 3; i++) {
      const watched = await watchedReport([facts([{ id: 'GHSA-old', severity: 'HIGH' }])]);
      await checkReport(watched, await findWatch(watched.reportId, watched.userId), now);
      await db().execute(sql`delete from "user"`);
    }

    const osvCalls = fetch.mock.calls.filter(([url]) => url.includes('osv'));
    expect(osvCalls).toHaveLength(1);
  });

  it('skips a package whose OSV call fails: nothing raised, the snapshot kept', async () => {
    stubRegistry(unchanged, { osv: true });
    const snapshot = [facts([{ id: 'GHSA-old', severity: 'HIGH' }])];
    const watched = await watchedReport(snapshot);

    const result = await checkReport(
      watched,
      await findWatch(watched.reportId, watched.userId),
      now,
    );

    expect(result).toEqual({ raised: [], failed: 1 });
    expect((await findWatch(watched.reportId, watched.userId))!.snapshot).toEqual(snapshot);
  });

  // A package left out of the snapshot (its call failed when the snapshot was made) gets its
  // baseline on the next check that reaches it, so what it gets after that is new.
  it('adds a package missing from the snapshot, so its later findings are new', async () => {
    stubRegistry(unchanged);
    const watched = await watchedReport([]);
    await checkReport(watched, await findWatch(watched.reportId, watched.userId), now);

    stubRegistry({
      ...unchanged,
      vulns: { '0.21.1': [...unchanged.vulns['0.21.1']!, { id: 'GHSA-new', severity: 'HIGH' }] },
    });
    const later = new Date(now.getTime() + 86_400_000);
    const { raised } = await checkReport(
      watched,
      await findWatch(watched.reportId, watched.userId),
      later,
    );

    expect(raised).toEqual([expect.objectContaining({ key: 'GHSA-new', alreadyThere: false })]);
  });

  it('marks the findings of the first check as already there and saves the snapshot', async () => {
    stubRegistry(unchanged);
    const watched = await watchedReport(null);

    const { raised } = await checkReport(watched, null, now);

    expect(raised).toEqual([expect.objectContaining({ key: 'GHSA-old', alreadyThere: true })]);
    const watch = await findWatch(watched.reportId, watched.userId);
    expect(watch).toMatchObject({ snapshotVersion: 1 });
    expect(watch!.snapshot!.map((f) => f.vulnerabilities)).toEqual([
      [{ id: 'GHSA-old', severity: 'HIGH' }],
    ]);
  });

  it('still raises the finding when the latest version cannot be checked', async () => {
    stubRegistry(
      {
        ...unchanged,
        vulns: {
          '0.21.1': [
            { id: 'GHSA-old', severity: 'HIGH' },
            { id: 'GHSA-new', severity: 'HIGH' },
          ],
        },
      },
      { osvVersion: '1.7.0' },
    );
    const watched = await watchedReport([facts([{ id: 'GHSA-old', severity: 'HIGH' }])]);

    const { raised } = await checkReport(
      watched,
      await findWatch(watched.reportId, watched.userId),
      now,
    );

    expect(raised).toEqual([expect.objectContaining({ key: 'GHSA-new' })]);
    const [finding] = await listFindings(watched.reportId, watched.userId);
    expect(finding!.facts.latest).toBeUndefined();
  });

  it('records when the report was checked', async () => {
    stubRegistry(unchanged);
    const watched = await watchedReport([facts([{ id: 'GHSA-old', severity: 'HIGH' }])]);

    await checkReport(watched, await findWatch(watched.reportId, watched.userId), now);

    expect((await findWatch(watched.reportId, watched.userId))!.checkedAt).toEqual(now);
  });
});
