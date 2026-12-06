import { sql } from 'drizzle-orm';
import type { Report } from 'shared';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { db, openDatabase } from '../db/client.js';
import { appendVersion, saveReport } from '../reports.js';
import { signedInUser } from '../testUsers.js';
import {
  dismissFindings,
  findProposal,
  findWatch,
  listFindings,
  type NewFinding,
  raiseFindings,
  saveProposal,
  saveSnapshot,
  setWatch,
} from './store.js';

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'memory');
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-that-is-long-enough-0123456789');
  vi.stubEnv('GITHUB_CLIENT_ID', 'client-id');
  vi.stubEnv('GITHUB_CLIENT_SECRET', 'client-secret');
  await openDatabase();
});

afterEach(async () => {
  await db().execute(sql`delete from reports`);
  await db().execute(sql`delete from "user"`);
});

const report = { need: 'make http requests', ranking: [] } as unknown as Report;
const snapshot = [
  {
    name: 'axios',
    version: '0.21.1',
    vulnerabilities: [{ id: 'GHSA-1', severity: 'HIGH' }],
    deprecated: null,
    latestReleaseDate: '2026-11-01T00:00:00.000Z',
  },
];
const finding: NewFinding = {
  package: 'axios',
  version: '0.21.1',
  kind: 'vulnerability',
  key: 'GHSA-1',
  facts: {
    source: 'OSV',
    page: 'https://osv.dev',
    fetchedAt: '2026-12-06T00:00:00.000Z',
    severity: 'HIGH',
  },
  alreadyThere: false,
};

async function ownedReport() {
  const alice = await signedInUser('alice');
  const id = crypto.randomUUID();
  await saveReport(id, alice.id, { need: 'make http requests', framework: 'Node' }, report);
  return { id, userId: alice.id };
}

async function count(table: string, id: string) {
  const rows = await db().execute(sql`select count(*)::int as n from ${sql.raw(table)}
    where report_id = ${id}`);
  return (rows.rows[0] as { n: number }).n;
}

describe('watch store', () => {
  it('turns the watch on for one report and reads it back', async () => {
    const { id, userId } = await ownedReport();

    expect(await findWatch(id, userId)).toBeNull();
    await setWatch(id, userId, true);

    expect(await findWatch(id, userId)).toMatchObject({ enabled: true, snapshot: null });
  });

  it('keeps the snapshot when the switch changes', async () => {
    const { id, userId } = await ownedReport();
    await saveSnapshot(id, userId, 1, snapshot);
    await setWatch(id, userId, true);

    expect(await findWatch(id, userId)).toMatchObject({
      enabled: true,
      snapshot,
      snapshotVersion: 1,
    });
  });

  it('stores a finding raised twice only once', async () => {
    const { id, userId } = await ownedReport();

    expect(await raiseFindings(id, userId, [finding], new Date())).toHaveLength(1);
    expect(await raiseFindings(id, userId, [finding], new Date())).toHaveLength(0);

    expect(await listFindings(id, userId)).toHaveLength(1);
  });

  it('keeps a dismissed finding dismissed when it is raised again', async () => {
    const { id, userId } = await ownedReport();
    await raiseFindings(id, userId, [finding], new Date());
    await dismissFindings(id, userId, new Date());

    await raiseFindings(id, userId, [finding], new Date());

    expect(await listFindings(id, userId)).toEqual([
      expect.objectContaining({ key: 'GHSA-1', status: 'dismissed' }),
    ]);
  });

  it('replaces a pending proposal with a newer one', async () => {
    const { id, userId } = await ownedReport();
    await saveProposal(id, userId, 1, { ...report, need: 'first' }, snapshot);
    await saveProposal(id, userId, 1, { ...report, need: 'second' }, snapshot);

    expect((await findProposal(id, userId))?.report.need).toBe('second');
    expect(await count('watch_proposals', id)).toBe(1);
  });

  it('accepts a version with the source watch', async () => {
    const { id, userId } = await ownedReport();

    await appendVersion(id, userId, report, 'watch');

    const rows = await db().execute(sql`select source from report_versions where report_id = ${id}
      order by version`);
    expect(rows.rows.map((row) => row.source)).toEqual(['pipeline', 'watch']);
  });

  it("reads nothing of another user's report", async () => {
    const { id, userId } = await ownedReport();
    await setWatch(id, userId, true);
    await raiseFindings(id, userId, [finding], new Date());
    await saveProposal(id, userId, 1, report, snapshot);
    const bob = await signedInUser('bob');

    expect(await findWatch(id, bob.id)).toBeNull();
    expect(await listFindings(id, bob.id)).toEqual([]);
    expect(await findProposal(id, bob.id)).toBeNull();
  });

  it('deletes the watch rows with the report', async () => {
    const { id, userId } = await ownedReport();
    await setWatch(id, userId, true);
    await raiseFindings(id, userId, [finding], new Date());
    await saveProposal(id, userId, 1, report, snapshot);

    await db().execute(sql`delete from reports where id = ${id}`);

    for (const table of ['report_watch', 'watch_findings', 'watch_proposals']) {
      expect(await count(table, id)).toBe(0);
    }
  });

  it('deletes the watch rows with the user', async () => {
    const { id, userId } = await ownedReport();
    await setWatch(id, userId, true);
    await raiseFindings(id, userId, [finding], new Date());
    await saveProposal(id, userId, 1, report, snapshot);

    await db().execute(sql`delete from "user" where id = ${userId}`);

    for (const table of ['report_watch', 'watch_findings', 'watch_proposals']) {
      expect(await count(table, id)).toBe(0);
    }
  });
});
