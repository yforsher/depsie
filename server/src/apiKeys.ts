import { createHash, randomBytes } from 'node:crypto';
import type { ApiKey, CreatedApiKey } from 'shared';
import { and, asc, eq } from 'drizzle-orm';
import { db } from './db/client.js';
import { apiKeys, user } from './db/schema.js';

// The prefix lets a person, or a secret scanner, recognise a leaked key.
const PREFIX = 'depsie_';

// A key is 256 random bits, so a plain SHA-256 cannot be reversed by guessing, and a fast hash
// allows the lookup by an indexed column.
const hashOf = (key: string) => createHash('sha256').update(key).digest('hex');

// The key itself is returned only here, once.
export async function createApiKey(userId: string, name: string): Promise<CreatedApiKey> {
  const key = PREFIX + randomBytes(32).toString('base64url');
  const [row] = await db()
    .insert(apiKeys)
    .values({ user_id: userId, name, hash: hashOf(key) })
    .returning();
  return { ...summary(row!), key };
}

export async function listApiKeys(userId: string): Promise<ApiKey[]> {
  const rows = await db()
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.user_id, userId))
    .orderBy(asc(apiKeys.created_at));
  return rows.map(summary);
}

// False when the key is not this user's or does not exist.
export async function revokeApiKey(id: string, userId: string) {
  const deleted = await db()
    .delete(apiKeys)
    .where(and(eq(apiKeys.id, id), eq(apiKeys.user_id, userId)))
    .returning({ id: apiKeys.id });
  return deleted.length > 0;
}

// The user an MCP request runs as; undefined for an unknown or revoked key. The login is the GitHub
// one, which the flag lists hold, so a user who only uses GitLab has none.
export async function userForKey(key: string) {
  const [row] = await db()
    .select({ id: user.id, login: user.githubLogin })
    .from(apiKeys)
    .innerJoin(user, eq(user.id, apiKeys.user_id))
    .where(eq(apiKeys.hash, hashOf(key)));
  return row && { id: row.id, login: row.login ?? undefined };
}

function summary(row: typeof apiKeys.$inferSelect): ApiKey {
  return { id: row.id, name: row.name, createdAt: row.created_at.toISOString() };
}
