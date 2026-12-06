import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { Report } from 'shared';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { db, openDatabase } from '../db/client.js';
import { appendVersion, saveReport } from '../reports.js';
import { signedInUser } from '../testUsers.js';
import type { PackageFacts } from './facts.js';
import {
  findProposal,
  findWatch,
  listFindings,
  type NewFinding,
  raiseFindings,
  saveProposal,
} from './store.js';

const clientDir = mkdtempSync(join(tmpdir(), 'client-dist-'));
writeFileSync(join(clientDir, 'index.html'), '<div id="root"></div>');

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

function appWith(watch = 'on') {
  vi.stubEnv('FEATURE_ACCOUNTS', 'on');
  vi.stubEnv('FEATURE_REPORT_LINKS', 'on');
  vi.stubEnv('FEATURE_WATCH', watch);
  return createApp(clientDir);
}

const report = { need: 'make http requests', ranking: [] } as unknown as Report;
const proposed = { need: 'make http requests', ranking: [], summary: null } as unknown as Report;
const snapshot: PackageFacts[] = [
  {
    name: 'ky',
    version: '1.7.0',
    vulnerabilities: [],
    deprecated: null,
    latestReleaseDate: '2026-11-01T00:00:00.000Z',
    fetchedAt: '2026-12-06T00:00:00.000Z',
  },
];
const finding: NewFinding = {
  package: 'axios',
  version: '0.21.1',
  kind: 'vulnerability',
  key: 'GHSA-new',
  facts: { source: 'OSV', page: 'https://osv.dev', fetchedAt: '2026-12-06T00:00:00.000Z' },
  alreadyThere: false,
};

async function reportOf(userId: string | null, expiresInDays = 100) {
  const id = crypto.randomUUID();
  await saveReport(id, userId, { need: report.need, framework: 'Node' }, report);
  await db().execute(
    sql`update reports set expires_at = now() + make_interval(days => ${expiresInDays}) where id = ${id}`,
  );
  return id;
}

// A report of alice's with an open finding and a pending proposal built from version 1.
async function withProposal() {
  const alice = await signedInUser('alice');
  const id = await reportOf(alice.id);
  await raiseFindings(id, alice.id, [finding], new Date());
  await saveProposal(id, alice.id, 1, proposed, snapshot);
  return { alice, id };
}

describe('watch routes', () => {
  it('answers 401 without a session', async () => {
    const app = appWith();
    const id = crypto.randomUUID();

    expect((await request(app).get(`/api/reports/${id}/watch`)).status).toBe(401);
    expect(
      (await request(app).put(`/api/reports/${id}/watch`).send({ enabled: true })).status,
    ).toBe(401);
  });

  it("answers 404 for another user's, an anonymous, an expired, a missing and a non-uuid report", async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    const ids = [
      await reportOf(bob.id),
      await reportOf(null),
      await reportOf(alice.id, -1),
      crypto.randomUUID(),
      'not-a-uuid',
    ];

    for (const id of ids) {
      const get = await request(app).get(`/api/reports/${id}/watch`).set('Cookie', alice.cookie);
      const put = await request(app)
        .put(`/api/reports/${id}/watch`)
        .set('Cookie', alice.cookie)
        .send({ enabled: true });
      const approve = await request(app)
        .post(`/api/reports/${id}/watch/approve`)
        .set('Cookie', alice.cookie);
      expect([get.status, put.status, approve.status]).toEqual([404, 404, 404]);
    }
    const rows = await db().execute(sql`select report_id from report_watch`);
    expect(rows.rows).toEqual([]);
  });

  it('answers 404 while watch is off or not on for the user', async () => {
    for (const watch of ['', 'bob']) {
      const app = appWith(watch);
      const alice = await signedInUser(`alice-${watch}`);
      const id = await reportOf(alice.id);

      const response = await request(app)
        .get(`/api/reports/${id}/watch`)
        .set('Cookie', alice.cookie);

      expect(response.status).toBe(404);
    }
  });

  it('turns the watch on for one report only', async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const watched = await reportOf(alice.id);
    const other = await reportOf(alice.id);

    const response = await request(app)
      .put(`/api/reports/${watched}/watch`)
      .set('Cookie', alice.cookie)
      .send({ enabled: true });

    expect(response.status).toBe(204);
    expect(await findWatch(watched, alice.id)).toMatchObject({ enabled: true });
    expect(await findWatch(other, alice.id)).toBeNull();
  });

  it('refuses a switch value that is not a boolean', async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const id = await reportOf(alice.id);

    const response = await request(app)
      .put(`/api/reports/${id}/watch`)
      .set('Cookie', alice.cookie)
      .send({ enabled: 'yes' });

    expect(response.status).toBe(400);
  });

  it('shows the owner the switch, the findings and the pending proposal', async () => {
    const app = appWith();
    const { alice, id } = await withProposal();

    const response = await request(app).get(`/api/reports/${id}/watch`).set('Cookie', alice.cookie);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      enabled: false,
      findings: [{ package: 'axios', key: 'GHSA-new', status: 'open', alreadyThere: false }],
      proposal: { report: proposed, createdAt: expect.any(String) },
    });
  });

  it('says for each open finding whether the pending proposal still has it', async () => {
    const app = appWith();
    const { alice, id } = await withProposal();

    const response = await request(app).get(`/api/reports/${id}/watch`).set('Cookie', alice.cookie);

    // The proposal ranks ky in place of axios.
    expect(response.body.findings[0].proposal).toEqual({ version: null, stillHas: false });
  });

  it('says nothing about a proposal when none is pending', async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const id = await reportOf(alice.id);
    await raiseFindings(id, alice.id, [finding], new Date());

    const response = await request(app).get(`/api/reports/${id}/watch`).set('Cookie', alice.cookie);

    expect(response.body.findings[0]).not.toHaveProperty('proposal');
  });

  it('changes no version and shows nothing through the share link until approved', async () => {
    const app = appWith();
    const { alice, id } = await withProposal();
    const link = await request(app).post(`/api/reports/${id}/share`).set('Cookie', alice.cookie);

    const shared = await request(app).get(`/api/s/${link.body.shareId}`);
    const owned = await request(app).get(`/api/reports/${id}`).set('Cookie', alice.cookie);

    expect(shared.body.report).toEqual(report);
    expect(JSON.stringify(shared.body)).not.toContain('GHSA-new');
    expect(owned.body.versions).toHaveLength(1);
  });

  it('approves the proposal as a version with the source watch', async () => {
    const app = appWith();
    const { alice, id } = await withProposal();

    const response = await request(app)
      .post(`/api/reports/${id}/watch/approve`)
      .set('Cookie', alice.cookie);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ version: 2, report: proposed });
    expect(response.body.versions.map((v: { source: string }) => v.source)).toEqual([
      'pipeline',
      'watch',
    ]);
    expect(await findProposal(id, alice.id)).toBeNull();
    expect(await findWatch(id, alice.id)).toMatchObject({ snapshot, snapshotVersion: 2 });
    expect((await listFindings(id, alice.id)).map((f) => f.status)).toEqual(['closed']);
  });

  // A refresh during the investigation adds a version before the proposal is stored, so the
  // proposal is built from an older version and is no longer pending.
  it('answers 404 to approve a proposal built from an older version, and drops it', async () => {
    const app = appWith();
    const { alice, id } = await withProposal();
    await appendVersion(id, alice.id, report, 'refresh');

    const response = await request(app)
      .post(`/api/reports/${id}/watch/approve`)
      .set('Cookie', alice.cookie);

    expect(response.status).toBe(404);
    expect(await findProposal(id, alice.id)).toBeNull();
    const owned = await request(app).get(`/api/reports/${id}`).set('Cookie', alice.cookie);
    expect(owned.body.versions.map((v: { source: string }) => v.source)).toEqual([
      'pipeline',
      'refresh',
    ]);
  });

  it('answers 404 to approve or dismiss without a pending proposal', async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const id = await reportOf(alice.id);
    await raiseFindings(id, alice.id, [finding], new Date());

    const approve = await request(app)
      .post(`/api/reports/${id}/watch/approve`)
      .set('Cookie', alice.cookie);
    const dismiss = await request(app)
      .post(`/api/reports/${id}/watch/dismiss`)
      .set('Cookie', alice.cookie);

    expect([approve.status, dismiss.status]).toEqual([404, 404]);
    expect((await listFindings(id, alice.id)).map((f) => f.status)).toEqual(['open']);
  });

  it('dismisses the proposal and its findings, which are not raised again', async () => {
    const app = appWith();
    const { alice, id } = await withProposal();

    const response = await request(app)
      .post(`/api/reports/${id}/watch/dismiss`)
      .set('Cookie', alice.cookie);

    expect(response.status).toBe(204);
    expect(await findProposal(id, alice.id)).toBeNull();
    expect(await raiseFindings(id, alice.id, [finding], new Date())).toEqual([]);
    expect((await listFindings(id, alice.id)).map((f) => f.status)).toEqual(['dismissed']);
    const owned = await request(app).get(`/api/reports/${id}`).set('Cookie', alice.cookie);
    expect(owned.body.versions).toHaveLength(1);
  });

  // A finding raised by a later run than the proposal's (its investigation held back by the 3-day
  // gap) is not one of its findings, so it stays open.
  it('dismisses only the findings raised before the proposal', async () => {
    const app = appWith();
    const { alice, id } = await withProposal();
    const tomorrow = new Date(Date.now() + 86_400_000);
    await raiseFindings(id, alice.id, [{ ...finding, key: 'GHSA-later' }], tomorrow);

    await request(app).post(`/api/reports/${id}/watch/dismiss`).set('Cookie', alice.cookie);

    const statuses = (await listFindings(id, alice.id)).map((f) => [f.key, f.status]);
    expect(statuses).toEqual([
      ['GHSA-new', 'dismissed'],
      ['GHSA-later', 'open'],
    ]);
  });

  it('marks watched reports and pending proposals in the list, only while watch is on', async () => {
    const { alice, id } = await withProposal();
    const plain = await reportOf(alice.id);
    await request(appWith())
      .put(`/api/reports/${id}/watch`)
      .set('Cookie', alice.cookie)
      .send({ enabled: true });

    const on = await request(appWith()).get('/api/reports').set('Cookie', alice.cookie);
    const off = await request(appWith('')).get('/api/reports').set('Cookie', alice.cookie);

    const byId = (body: { id: string }[]) => new Map(body.map((summary) => [summary.id, summary]));
    expect(byId(on.body).get(id)).toMatchObject({ watched: true, proposal: true });
    expect(byId(on.body).get(plain)).toMatchObject({ watched: false, proposal: false });
    expect(byId(off.body).get(id)).not.toHaveProperty('watched');
  });
});
