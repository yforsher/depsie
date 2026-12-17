import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiKey, listApiKeys, revokeApiKey, userForKey } from './apiKeys.js';
import { db, openDatabase } from './db/client.js';
import { apiKeys, user } from './db/schema.js';
import { signedInUser } from './testUsers.js';

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'memory');
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-that-is-long-enough-0123456789');
  vi.stubEnv('GITHUB_CLIENT_ID', 'client-id');
  vi.stubEnv('GITHUB_CLIENT_SECRET', 'client-secret');
  await openDatabase();
});

afterEach(async () => {
  await db().execute(sql`delete from "user"`);
});

describe('createApiKey', () => {
  it('returns a depsie_ key once and stores only its hash', async () => {
    const alice = await signedInUser('alice');

    const created = await createApiKey(alice.id, 'laptop');

    expect(created.key).toMatch(/^depsie_[A-Za-z0-9_-]{43}$/);
    expect(created).toMatchObject({ name: 'laptop', createdAt: expect.any(String) });
    const [row] = await db().select().from(apiKeys);
    expect(Object.values(row!).map(String)).not.toContain(created.key);
    expect(JSON.stringify(row)).not.toContain(created.key.slice('depsie_'.length));
  });
});

describe('userForKey', () => {
  it("finds the key's user and login", async () => {
    const alice = await signedInUser('alice');
    const { key } = await createApiKey(alice.id, 'laptop');

    expect(await userForKey(key)).toEqual({ id: alice.id, login: 'alice' });
  });

  it('finds no login for a user without a GitHub login', async () => {
    const alice = await signedInUser('alice', 'gitlab');
    const { key } = await createApiKey(alice.id, 'laptop');

    expect(await userForKey(key)).toEqual({ id: alice.id, login: undefined });
  });

  it('finds nothing for an unknown or a revoked key', async () => {
    const alice = await signedInUser('alice');
    const { id, key } = await createApiKey(alice.id, 'laptop');
    expect(await userForKey('depsie_unknown')).toBeUndefined();

    await revokeApiKey(id, alice.id);

    expect(await userForKey(key)).toBeUndefined();
  });
});

describe('listApiKeys', () => {
  it("lists only the user's keys, without the key or its hash", async () => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    await createApiKey(alice.id, 'laptop');
    await createApiKey(alice.id, 'desktop');
    await createApiKey(bob.id, 'bob key');

    const keys = await listApiKeys(alice.id);

    expect(keys.map((k) => k.name).sort()).toEqual(['desktop', 'laptop']);
    for (const key of keys) expect(Object.keys(key).sort()).toEqual(['createdAt', 'id', 'name']);
  });
});

describe('revokeApiKey', () => {
  it("changes nothing for another user's key", async () => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    const { id, key } = await createApiKey(alice.id, 'laptop');

    expect(await revokeApiKey(id, bob.id)).toBe(false);

    expect(await userForKey(key)).toEqual({ id: alice.id, login: 'alice' });
  });
});

describe('account deletion', () => {
  it("deletes the user's keys", async () => {
    const alice = await signedInUser('alice');
    const { key } = await createApiKey(alice.id, 'laptop');

    await db().delete(user).where(eq(user.id, alice.id));

    expect(await db().select().from(apiKeys)).toEqual([]);
    expect(await userForKey(key)).toBeUndefined();
  });
});
