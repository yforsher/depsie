import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { Report } from 'shared';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { db, openDatabase } from '../db/client.js';
import { fakeFetch } from '../fixtureResponses.js';
import { signedInUser } from '../testUsers.js';
import { findProposal, findWatch, listFindings, raiseFindings, saveProposal } from './store.js';

const clientDir = mkdtempSync(join(tmpdir(), 'client-dist-'));
writeFileSync(join(clientDir, 'index.html'), '<div id="root"></div>');

const body = { need: 'validate forms', framework: 'React' };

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
  await db().execute(sql`delete from reports`);
  await db().execute(sql`delete from "user"`);
  await db().execute(sql`delete from ai_usage`);
});

function appWith(flags: { watch: string; reportLinks?: string }) {
  vi.stubEnv('FEATURE_ACCOUNTS', 'on');
  vi.stubEnv('FEATURE_WATCH', flags.watch);
  vi.stubEnv('FEATURE_REPORT_LINKS', flags.reportLinks ?? '');
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  return createApp(clientDir);
}

const outsideCalls = () => vi.mocked(fetch).mock.calls.length;

// A signed-in report made by the pipeline, and the number of outside calls a refresh of it makes.
async function savedAndRefreshed(app: ReturnType<typeof appWith>, login: string) {
  const user = await signedInUser(login);
  const created = await request(app).post('/api/report').set('Cookie', user.cookie).send(body);
  const id = created.body.saved.id as string;
  vi.mocked(fetch).mockClear();
  const refreshed = await request(app)
    .post(`/api/reports/${id}/refresh`)
    .set('Cookie', user.cookie);
  return { user, id, report: refreshed.body.report as Report, calls: outsideCalls() };
}

describe('the snapshot of a new version', () => {
  it('replaces the snapshot with the refreshed facts, with no extra outside call', async () => {
    const watching = await savedAndRefreshed(appWith({ watch: 'on' }), 'alice');
    const notWatching = await savedAndRefreshed(appWith({ watch: '' }), 'bob');

    const watch = await findWatch(watching.id, watching.user.id);
    expect(watch).toMatchObject({ enabled: false, snapshotVersion: 2 });
    expect(watch!.snapshot!.map((facts) => facts.name)).toEqual(
      watching.report.ranking.map((entry) => entry.name),
    );
    expect(watching.calls).toBe(notWatching.calls);
  });

  it('writes no snapshot while the watch flag is off for the owner', async () => {
    const { id, user } = await savedAndRefreshed(appWith({ watch: 'carol' }), 'alice');

    expect(await findWatch(id, user.id)).toBeNull();
  });

  it('drops a pending proposal and closes the open findings', async () => {
    const app = appWith({ watch: 'on' });
    const alice = await signedInUser('alice');
    const created = await request(app).post('/api/report').set('Cookie', alice.cookie).send(body);
    const id = created.body.saved.id as string;
    await raiseFindings(
      id,
      alice.id,
      [
        {
          package: 'zod',
          version: '3.0.0',
          kind: 'deprecation',
          key: 'deprecation',
          facts: { source: 'npm', page: 'https://www.npmjs.com', fetchedAt: '2026-12-06' },
          alreadyThere: false,
        },
      ],
      new Date(),
    );
    await saveProposal(id, alice.id, 1, created.body.report, []);

    await request(app).post(`/api/reports/${id}/refresh`).set('Cookie', alice.cookie);

    expect(await findProposal(id, alice.id)).toBeNull();
    expect((await listFindings(id, alice.id)).map((finding) => finding.status)).toEqual(['closed']);
  });

  it('writes no snapshot for an anonymous report', async () => {
    const app = appWith({ watch: 'on', reportLinks: 'on' });

    const created = await request(app).post('/api/report').send(body);

    expect(created.body.saved).not.toBeNull();
    const rows = await db().execute(sql`select report_id from report_watch`);
    expect(rows.rows).toEqual([]);
  });
});
