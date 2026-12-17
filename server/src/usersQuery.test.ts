import { sql } from 'drizzle-orm';
import { beforeAll, expect, it, vi } from 'vitest';
import { db, openDatabase } from './db/client.js';
import { signedInUser } from './testUsers.js';
import { USERS_QUERY } from './usersQuery.js';

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'memory');
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-that-is-long-enough-0123456789');
  await openDatabase();
});

it('lists the users, oldest first, with their GitHub and GitLab logins', async () => {
  await signedInUser('alice');
  await signedInUser('bob', 'gitlab');

  const users = await db().execute(sql.raw(USERS_QUERY));

  expect(users.rows).toMatchObject([
    { github: 'alice', gitlab: null, name: 'Alice', reports: 0, lastActive: null },
    { github: null, gitlab: 'bob', name: 'Alice', reports: 0, lastActive: null },
  ]);
});
