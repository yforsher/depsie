import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import type { RequestHandler } from 'express';
import { db } from './db/client.js';
import { aiUsage } from './db/schema.js';
import { log } from './log.js';
import type { User } from './users.js';

// Every limit on reports, in one place, counted in reports rather than dollars so users see a
// number they understand. Each report costs two AI calls (about $0.0023 in all).
export const REPORTS_PER_HOUR = 10;
export const USER_DAILY_REPORTS = 10;
// Anonymous reports per IP in 24 hours, so one visitor cannot use up the shared daily cap. Kept
// in memory: an IP is never stored.
export const ANONYMOUS_REPORTS_PER_IP_PER_DAY = 10;
// Shared by all anonymous use (about $1), so a burst from many IPs still has a fixed daily cost.
export const ANONYMOUS_DAILY_REPORTS = 400;
export const HOURLY_LIMIT_REACHED = `Too many reports: the limit is ${REPORTS_PER_HOUR} per hour.`;
// MCP tool calls that make no AI call, per user, so the endpoint is not a free npm and OSV proxy.
export const MCP_TOOL_CALLS_PER_HOUR = 60;

// The answer while the database cannot be reached: no report can be checked against the caps.
export const UNAVAILABLE = 'Reports are unavailable right now.';

// Today in UTC, as ai_usage stores it (YYYY-MM-DD).
export function utcToday() {
  return new Date().toISOString().slice(0, 10);
}

// Today's AI calls of one source by one signed-in user, or by all anonymous use together.
async function callsToday(userId: string | null, sources: string[]) {
  const owner = userId ? eq(aiUsage.user_id, userId) : isNull(aiUsage.user_id);
  const [row] = await db()
    .select({ calls: count() })
    .from(aiUsage)
    .where(and(owner, inArray(aiUsage.source, sources), eq(aiUsage.day, utcToday())));
  // A count always returns one row.
  return row!.calls;
}

// Every report and refresh makes one query expansion call first, recorded even when the report
// then fails; an update of the current packages makes one package_update call instead.
export const REPORT_SOURCES = ['query_expansion', 'package_update'];

const reportsToday = (userId: string | null) => callsToday(userId, REPORT_SOURCES);

export const DAILY_CAP_REACHED =
  'The daily limit for reports was reached; it resets at midnight UTC.';

// The one daily cap rule, for the form, refresh and MCP. Throws when the database cannot be read.
export async function dailyCapReached(userId: string | null) {
  const reports = await reportsToday(userId);
  return reports >= (userId ? USER_DAILY_REPORTS : ANONYMOUS_DAILY_REPORTS);
}

// The chat (agents plan, Part 4) has its own cap in turns, apart from reports. A turn's first AI
// call is recorded as chat_turn and the later ones as chat_step, so a turn counts once its first
// call is recorded, even when it then fails.
export const CHAT_TURNS_PER_DAY = 30;
// Model calls per turn, and the tokens (prompt plus completion) all of a turn's calls may use
// before another call: the step limit alone does not bound a turn's cost, since every later call
// sends the earlier tool results again (decided 2026-12-03).
export const CHAT_STEPS_PER_TURN = 6;
export const CHAT_TOKENS_PER_TURN = 60_000;
// Stored messages the model gets with a new one: the conversation is bounded, not the whole history.
export const CHAT_HISTORY_MESSAGES = 10;
export const CHAT_CAP_REACHED = `The daily limit of ${CHAT_TURNS_PER_DAY} chat turns was reached; it resets at midnight UTC.`;

export const chatTurnsToday = (userId: string) => callsToday(userId, ['chat_turn']);

// Throws when the database cannot be read, so no turn runs unchecked.
export async function chatCapReached(userId: string) {
  return (await chatTurnsToday(userId)) >= CHAT_TURNS_PER_DAY;
}

// The watch agent (agents plan, Part 5) runs without the user asking, so it uses neither reports
// nor chat turns and has its own limits (decided 2026-12-06). An investigation's first AI call is
// recorded as watch_investigation and the later ones as watch_step.
export const WATCH_REPORT_GAP_DAYS = 3;
export const WATCH_INVESTIGATIONS_PER_USER = 3;
// For all users together: a cost cap however many turn the watch on.
export const WATCH_INVESTIGATIONS_PER_DAY = 100;
// Model calls and tokens per investigation, as a chat turn's budget.
export const WATCH_STEPS = 8;
export const WATCH_TOKENS = 60_000;
// A run that takes longer stops; the reports left are checked first the next day.
export const WATCH_RUN_MINUTES = 30;
// Outside calls at once during a run, so npm and OSV get no burst.
export const WATCH_CONCURRENCY = 5;

const DAY_MS = 24 * 60 * 60 * 1000;

async function investigationsToday(userId?: string) {
  const [row] = await db()
    .select({ calls: count() })
    .from(aiUsage)
    .where(
      and(
        userId ? eq(aiUsage.user_id, userId) : undefined,
        eq(aiUsage.source, 'watch_investigation'),
        eq(aiUsage.day, utcToday()),
      ),
    );
  return row!.calls;
}

// Whether a report with a new finding may be investigated now: at most one investigation per
// report every 3 days, 3 per user a day and 100 a day for all users.
export async function watchInvestigationAllowed(
  userId: string,
  investigatedAt: Date | null,
  now = new Date(),
) {
  if (investigatedAt && now.getTime() - investigatedAt.getTime() < WATCH_REPORT_GAP_DAYS * DAY_MS) {
    return false;
  }
  if ((await investigationsToday(userId)) >= WATCH_INVESTIGATIONS_PER_USER) return false;
  return (await investigationsToday()) < WATCH_INVESTIGATIONS_PER_DAY;
}

// Runs before any AI call. Without the database the count cannot be checked, so no report runs.
export const checkDailyCap: RequestHandler = async (_req, res, next) => {
  const userId = (res.locals.user as User | undefined)?.id ?? null;
  let reached: boolean;
  try {
    reached = await dailyCapReached(userId);
  } catch (error) {
    log(`daily cap check failed: ${(error as Error).message}`, 'ERROR');
    res.status(503).json({ error: UNAVAILABLE });
    return;
  }
  if (reached) {
    log('daily report cap reached');
    res.status(429).json({ error: DAILY_CAP_REACHED });
    return;
  }
  next();
};
