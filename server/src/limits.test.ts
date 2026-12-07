import { sql } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { db, openDatabase } from './db/client.js';
import { aiUsage } from './db/schema.js';
import {
  CHAT_TURNS_PER_DAY,
  chatCapReached,
  dailyCapReached,
  USER_DAILY_REPORTS,
  WATCH_INVESTIGATIONS_PER_DAY,
  WATCH_INVESTIGATIONS_PER_USER,
  watchInvestigationAllowed,
} from './limits.js';
import { signedInUser } from './testUsers.js';
import { recordAiUsage, setPackageUpdate, usageOf, withUsageUser } from './usage.js';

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

  // "Update the current packages" makes no query expansion call: its comparison counts instead.
  it('counts an update of the current packages as a report', async () => {
    const alice = await signedInUser('alice');
    await reportsToday(alice.id, USER_DAILY_REPORTS - 1);
    await callsToday(alice.id, 'package_update', 1);

    expect(await dailyCapReached(alice.id)).toBe(true);
    expect((await usageOf(alice.id)).todayReports).toBe(USER_DAILY_REPORTS);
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

describe('watchInvestigationAllowed', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const now = new Date('2026-12-06T12:00:00Z');

  it('waits 3 days after a report was last investigated', async () => {
    const alice = await signedInUser('alice');

    expect(
      await watchInvestigationAllowed(alice.id, new Date(now.getTime() - 2 * DAY_MS), now),
    ).toBe(false);
    expect(
      await watchInvestigationAllowed(alice.id, new Date(now.getTime() - 3 * DAY_MS), now),
    ).toBe(true);
    expect(await watchInvestigationAllowed(alice.id, null, now)).toBe(true);
  });

  it("stops a user's investigations at the daily limit, not another user's", async () => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    await callsToday(alice.id, 'watch_investigation', WATCH_INVESTIGATIONS_PER_USER);
    await callsToday(alice.id, 'watch_step', 5);

    expect(await watchInvestigationAllowed(alice.id, null)).toBe(false);
    expect(await watchInvestigationAllowed(bob.id, null)).toBe(true);
  });

  it('stops everyone at the limit for all users together', async () => {
    const users = await Promise.all(
      Array.from({ length: WATCH_INVESTIGATIONS_PER_DAY / 2 }, (_, i) => signedInUser(`user${i}`)),
    );
    for (const user of users) await callsToday(user.id, 'watch_investigation', 2);
    const alice = await signedInUser('alice');

    expect(await watchInvestigationAllowed(alice.id, null)).toBe(false);
  });

  it('uses up no reports and no chat turns', async () => {
    const alice = await signedInUser('alice');
    await callsToday(alice.id, 'watch_investigation', 3);
    await callsToday(alice.id, 'watch_step', 5);

    const usage = await usageOf(alice.id);
    expect(usage.todayReports).toBe(0);
    expect(usage.todayChatTurns).toBe(0);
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

describe('setPackageUpdate', () => {
  it('records the comparison call as package_update and leaves other calls alone', async () => {
    const alice = await signedInUser('alice');

    await withUsageUser(alice.id, async () => {
      setPackageUpdate();
      recordAiUsage('comparison', 'm', 1, 1, 0);
      recordAiUsage('query_expansion', 'm', 1, 1, 0);
    });

    await vi.waitFor(async () => {
      const sources = (await db().select().from(aiUsage)).map((row) => row.source).sort();
      expect(sources).toEqual(['package_update', 'query_expansion']);
    });
  });
});
