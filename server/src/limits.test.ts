import { sql } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { db, openDatabase } from './db/client.js';
import { aiUsage } from './db/schema.js';
import {
  CHAT_TURNS_PER_DAY,
  chatCapReached,
  dailyCapReached,
  USER_DAILY_REPORTS,
} from './limits.js';
import { signedInUser } from './testUsers.js';
import { recordAiUsage, withUsageUser } from './usage.js';

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'memory');
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-that-is-long-enough-0123456789');
  vi.stubEnv('GITHUB_CLIENT_ID', 'client-id');
  vi.stubEnv('GITHUB_CLIENT_SECRET', 'client-secret');
  await openDatabase();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db().execute(sql`delete from "user"`);
  await db().execute(sql`delete from ai_usage`);
});

// One report of the user today, as the pipeline records it.
async function reportsToday(userId: string, count: number) {
  await callsToday(userId, 'query_expansion', count);
}

async function callsToday(userId: string, source: string, count: number) {
  const rows = Array.from({ length: count }, () => ({
    user_id: userId,
    source,
    model: 'm',
    prompt_tokens: 1,
    completion_tokens: 1,
    cost: 0,
  }));
  await db().insert(aiUsage).values(rows);
}

describe('dailyCapReached', () => {
  it('is false under the cap and true at it', async () => {
    const alice = await signedInUser('alice');
    await reportsToday(alice.id, USER_DAILY_REPORTS - 1);
    expect(await dailyCapReached(alice.id)).toBe(false);

    await reportsToday(alice.id, 1);

    expect(await dailyCapReached(alice.id)).toBe(true);
  });

  it('throws when the database cannot be read, so no report runs unchecked', async () => {
    vi.spyOn(db(), 'select').mockImplementation(() => {
      throw new Error('database unreachable');
    });

    await expect(dailyCapReached('user-1')).rejects.toThrow('database unreachable');
  });
});

describe('chatCapReached', () => {
  it('counts the first call of each turn today: false under the cap and true at it', async () => {
    const alice = await signedInUser('alice');
    await callsToday(alice.id, 'chat_turn', CHAT_TURNS_PER_DAY - 1);
    expect(await chatCapReached(alice.id)).toBe(false);

    await callsToday(alice.id, 'chat_turn', 1);

    expect(await chatCapReached(alice.id)).toBe(true);
  });

  it("does not count later steps of a turn, reports or another user's turns", async () => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    await callsToday(alice.id, 'chat_turn', CHAT_TURNS_PER_DAY - 1);
    await callsToday(alice.id, 'chat_step', 5);
    await callsToday(alice.id, 'query_expansion', 5);
    await callsToday(bob.id, 'chat_turn', 5);

    expect(await chatCapReached(alice.id)).toBe(false);
  });

  it('leaves the report cap alone', async () => {
    const alice = await signedInUser('alice');
    await callsToday(alice.id, 'chat_turn', CHAT_TURNS_PER_DAY);

    expect(await dailyCapReached(alice.id)).toBe(false);
  });
});

describe('withUsageUser', () => {
  it('records the AI calls made inside it with that user', async () => {
    const alice = await signedInUser('alice');

    await withUsageUser(alice.id, async () => recordAiUsage('comparison', 'm', 1, 1, 0));

    await vi.waitFor(async () => {
      const rows = await db().select().from(aiUsage);
      expect(rows).toEqual([expect.objectContaining({ user_id: alice.id, source: 'comparison' })]);
    });
  });
});
