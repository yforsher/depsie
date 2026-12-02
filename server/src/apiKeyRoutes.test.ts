import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { userForKey } from './apiKeys.js';
import { db, openDatabase } from './db/client.js';
import { signedInUser } from './testUsers.js';

const clientDir = mkdtempSync(join(tmpdir(), 'client-dist-'));
writeFileSync(join(clientDir, 'index.html'), '<div id="root"></div>');

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'memory');
  vi.stubEnv('FEATURE_ACCOUNTS', 'on');
  vi.stubEnv('FEATURE_MCP', 'on');
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-that-is-long-enough-0123456789');
  vi.stubEnv('GITHUB_CLIENT_ID', 'client-id');
  vi.stubEnv('GITHUB_CLIENT_SECRET', 'client-secret');
  await openDatabase();
});

afterEach(async () => {
  vi.stubEnv('FEATURE_MCP', 'on');
  await db().execute(sql`delete from "user"`);
});

describe('API key routes', () => {
  it('creates a key shown once, then lists it by name and date only', async () => {
    const alice = await signedInUser('alice');
    const app = createApp(clientDir);

    const created = await request(app)
      .post('/api/keys')
      .set('Cookie', alice.cookie)
      .send({ name: 'laptop' });
    const list = await request(app).get('/api/keys').set('Cookie', alice.cookie);

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'laptop', key: expect.stringMatching(/^depsie_/) });
    expect(list.body).toEqual([
      { id: created.body.id, name: 'laptop', createdAt: expect.any(String) },
    ]);
  });

  it.each([
    ['empty', ''],
    ['51 characters', 'x'.repeat(51)],
  ])('refuses a name that is %s', async (_case, name) => {
    const alice = await signedInUser('alice');

    const response = await request(createApp(clientDir))
      .post('/api/keys')
      .set('Cookie', alice.cookie)
      .send({ name });

    expect(response.status).toBe(400);
  });

  it('revokes a key, which then finds no user', async () => {
    const alice = await signedInUser('alice');
    const app = createApp(clientDir);
    const { body } = await request(app)
      .post('/api/keys')
      .set('Cookie', alice.cookie)
      .send({ name: 'laptop' });

    const response = await request(app).delete(`/api/keys/${body.id}`).set('Cookie', alice.cookie);

    expect(response.status).toBe(204);
    expect(await userForKey(body.key)).toBeUndefined();
  });

  it("answers 404 for another user's key or an id that is not a uuid", async () => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    const app = createApp(clientDir);
    const { body } = await request(app)
      .post('/api/keys')
      .set('Cookie', alice.cookie)
      .send({ name: 'laptop' });

    const other = await request(app).delete(`/api/keys/${body.id}`).set('Cookie', bob.cookie);
    const notUuid = await request(app).delete('/api/keys/nope').set('Cookie', alice.cookie);

    expect(other.status).toBe(404);
    expect(notUuid.status).toBe(404);
    expect(await userForKey(body.key)).toEqual({ id: alice.id, login: 'alice' });
  });

  it('is 401 without a session', async () => {
    const app = createApp(clientDir);

    expect((await request(app).get('/api/keys')).status).toBe(401);
    expect((await request(app).post('/api/keys').send({ name: 'x' })).status).toBe(401);
  });

  it('is 404 while mcp is off, or not on for the caller', async () => {
    const alice = await signedInUser('alice');
    vi.stubEnv('FEATURE_MCP', 'bob');
    const listed = await request(createApp(clientDir)).get('/api/keys').set('Cookie', alice.cookie);
    vi.stubEnv('FEATURE_MCP', '');
    const off = await request(createApp(clientDir)).get('/api/keys').set('Cookie', alice.cookie);

    expect(listed.status).toBe(404);
    expect(off.status).toBe(404);
  });
});
