import { relations, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import type { Dependency, EvidenceRef, Report } from 'shared';
import type { FindingFacts, PackageFacts } from '../watch/facts.js';

// Anonymous analytics: one row per visit and per report request. Never the need text,
// dependency names, the report or the IP address.
export const events = pgTable(
  'events',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    at: timestamp({ withTimezone: true }).notNull().defaultNow(),
    kind: text().notNull(),
    // Hash of the IP with a salt that is replaced daily and never stored, so it only links the
    // events of one visitor within one day.
    visitor: text().notNull(),
    // ISO 3166 country code from the IP; null when unknown.
    country: text(),
    // Report requests only.
    framework: text(),
    status: smallint(),
    // No tokens or cost: those live only in ai_usage, so events cannot be matched to a signed-in
    // user's calls.
  },
  // Named as Postgres named the inline check in the hand-made table, so both schemas compare equal.
  (table) => [check('events_kind_check', sql`${table.kind} in ('visit', 'report')`)],
);

// One row per AI call, with the signed-in user (null when anonymous). The daily report caps and the
// usage page read only this table; the anonymous events table is never linked to users.
export const aiUsage = pgTable(
  'ai_usage',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    user_id: text().references(() => user.id, { onDelete: 'cascade' }),
    // The AI step, for example query_expansion or comparison.
    source: text().notNull(),
    model: text().notNull(),
    prompt_tokens: integer().notNull(),
    completion_tokens: integer().notNull(),
    cost: numeric({ mode: 'number' }).notNull(),
    // The UTC day only, not the time: enough for the daily caps, and it keeps a user's calls from
    // being matched by time to the anonymous events rows.
    day: date({ mode: 'string' })
      .notNull()
      .default(sql`(now() at time zone 'utc')::date`),
    // The saved report the call was made for; empty when the report is not saved. No foreign key:
    // the row is written during the pipeline, before the report row exists.
    report_id: uuid(),
  },
  (table) => [
    index('ai_usage_day_idx').on(table.day),
    index('ai_usage_user_id_day_idx').on(table.user_id, table.day),
  ],
);

// Better Auth tables, generated with `npx auth generate --adapter drizzle --dialect pg` from
// src/auth.ts. Deleting a user cascades to their sessions, accounts and every user-owned row.
export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').default(false).notNull(),
  image: text('image'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at')
    .defaultNow()
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
  githubLogin: text('github_login'),
  gitlabLogin: text('gitlab_login'),
});

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [index('session_userId_idx').on(table.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at'),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index('account_userId_idx').on(table.userId)],
);

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at')
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)],
);

// A saved report: the request it answers and when it is deleted (src/retention.ts). No user for an
// anonymous report. The content is in report_versions.
export const reports = pgTable(
  'reports',
  {
    id: uuid().primaryKey(),
    user_id: text().references(() => user.id, { onDelete: 'cascade' }),
    // The id in the share link; null until a link is created, and cleared when it is revoked.
    share_id: text().unique(),
    need: text().notNull(),
    framework: text().notNull(),
    dependencies: jsonb().$type<Dependency[]>().notNull(),
    expires_at: timestamp({ withTimezone: true }).notNull(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('reports_user_id_idx').on(table.user_id),
    index('reports_expires_at_idx').on(table.expires_at),
  ],
);

// Every change to a report appends a version; earlier versions are never edited.
export const reportVersions = pgTable(
  'report_versions',
  {
    report_id: uuid()
      .notNull()
      .references(() => reports.id, { onDelete: 'cascade' }),
    version: integer().notNull(),
    // The shared report schema version the report was saved with (REPORT_SCHEMA_VERSION).
    schema_version: integer().notNull(),
    report: jsonb().notNull(),
    source: text().notNull(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.report_id, table.version] }),
    check(
      'report_versions_source_check',
      sql`${table.source} in ('pipeline', 'refresh', 'chat', 'agent', 'watch')`,
    ),
  ],
);

// The chat about a saved report: the owner's messages and the replies, deleted with the report and
// with the user. The identity id orders them, since one turn can write two rows in the same instant.
export const reportMessages = pgTable(
  'report_messages',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    report_id: uuid()
      .notNull()
      .references(() => reports.id, { onDelete: 'cascade' }),
    user_id: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text().notNull(),
    text: text().notNull(),
    // Replies only: the checked evidence references and whether the data answered the question.
    evidence: jsonb().$type<EvidenceRef[]>(),
    answered: boolean(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('report_messages_report_id_idx').on(table.report_id),
    check('report_messages_role_check', sql`${table.role} in ('user', 'assistant')`),
  ],
);

// The watch on a saved report (agents plan, Part 5): the owner's switch, the snapshot of the
// watched facts of its latest version, and when the watch last checked and investigated it. Kept
// while the owner has the watch flag, even with the switch off, so a report switched on later is
// compared with its own data.
export const reportWatch = pgTable('report_watch', {
  report_id: uuid()
    .primaryKey()
    .references(() => reports.id, { onDelete: 'cascade' }),
  user_id: text()
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  enabled: boolean().notNull().default(false),
  snapshot: jsonb().$type<PackageFacts[]>(),
  snapshot_version: integer(),
  checked_at: timestamp({ withTimezone: true }),
  investigated_at: timestamp({ withTimezone: true }),
});

// What the watch raised on a report. Unique per package version and finding, so a finding raised
// or dismissed once is never raised again.
export const watchFindings = pgTable(
  'watch_findings',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    report_id: uuid()
      .notNull()
      .references(() => reports.id, { onDelete: 'cascade' }),
    user_id: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    package: text().notNull(),
    version: text().notNull(),
    kind: text().notNull(),
    // The OSV id of a vulnerability, or the kind for the other findings.
    key: text().notNull(),
    facts: jsonb().$type<FindingFacts>().notNull(),
    // Found at the first check of a report saved before it had a snapshot.
    already_there: boolean().notNull(),
    status: text().notNull().default('open'),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('watch_findings_finding_unique').on(
      table.report_id,
      table.package,
      table.version,
      table.kind,
      table.key,
    ),
    check(
      'watch_findings_kind_check',
      sql`${table.kind} in ('vulnerability', 'deprecation', 'no_release')`,
    ),
    check('watch_findings_status_check', sql`${table.status} in ('open', 'dismissed', 'closed')`),
  ],
);

// The pending proposal of a report, at most one: a report written by the comparison call for the
// owner to approve or dismiss, with the facts of its packages, which become the snapshot if approved.
export const watchProposals = pgTable('watch_proposals', {
  report_id: uuid()
    .primaryKey()
    .references(() => reports.id, { onDelete: 'cascade' }),
  user_id: text()
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  // The version it was built from.
  base_version: integer().notNull(),
  report: jsonb().$type<Report>().notNull(),
  schema_version: integer().notNull(),
  snapshot: jsonb().$type<PackageFacts[]>().notNull(),
  created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

// Personal API keys for the MCP endpoint (src/apiKeys.ts). Only the SHA-256 hash of a key is kept;
// revoking deletes the row, and deleting the user deletes their keys.
export const apiKeys = pgTable(
  'api_keys',
  {
    id: uuid().primaryKey().defaultRandom(),
    user_id: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    hash: text().notNull().unique(),
    created_at: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('api_keys_user_id_idx').on(table.user_id)],
);

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}));
