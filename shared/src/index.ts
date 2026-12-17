import semver from 'semver';
import * as z from 'zod';

export const frameworks = [
  'React',
  'Next.js',
  'React Native',
  'Vue',
  'Nuxt',
  'Angular',
  'Svelte',
  'Solid',
  'Node.js',
  'Express',
  'Fastify',
  'NestJS',
  'No framework',
] as const;
export type Framework = (typeof frameworks)[number];

// Size limits keep the AI prompt, and so the cost per request, bounded.
// 214 is npm's own maximum package name length.
export const dependencySchema = z.object({
  name: z.string().min(1).max(214),
  range: z.string().min(1).max(100),
});
export type Dependency = z.infer<typeof dependencySchema>;

// The package.json privacy filter (client/AGENTS.md), shared so the server applies the same rules to
// input that does not pass through the browser (MCP).

// Public scopes whose packages may be sent; the client's settings field can add more.
export const allowedScopes = [
  '@angular',
  '@apollo',
  '@astrojs',
  '@aws-sdk',
  '@azure',
  '@babel',
  '@biomejs',
  '@chakra-ui',
  '@changesets',
  '@cloudflare',
  '@commitlint',
  '@dnd-kit',
  '@emotion',
  '@esbuild',
  '@eslint',
  '@expo',
  '@fastify',
  '@firebase',
  '@floating-ui',
  '@fontsource',
  '@fortawesome',
  '@google-cloud',
  '@graphql-tools',
  '@headlessui',
  '@hookform',
  '@mantine',
  '@mui',
  '@nestjs',
  '@next',
  '@nuxt',
  '@nuxtjs',
  '@nx',
  '@octokit',
  '@playwright',
  '@prisma',
  '@radix-ui',
  '@react-native',
  '@react-native-community',
  '@reduxjs',
  '@remix-run',
  '@rollup',
  '@sentry',
  '@solid-primitives',
  '@solidjs',
  '@storybook',
  '@stripe',
  '@supabase',
  '@sveltejs',
  '@swc',
  '@tailwindcss',
  '@tanstack',
  '@testing-library',
  '@tiptap',
  '@trpc',
  '@types',
  '@typescript-eslint',
  '@vercel',
  '@vitejs',
  '@vitest',
  '@vue',
  '@vueuse',
];

export type SkipReason = 'scope-not-allowed' | 'non-registry';

export interface SkippedDependency extends Dependency {
  reason: SkipReason;
}

export interface FilterResult {
  sent: Dependency[];
  skipped: SkippedDependency[];
}

const distTag = /^[a-z][a-z0-9._-]*$/i;

export function filterDependencies(deps: Dependency[], extraScopes: string[] = []): FilterResult {
  const allowed = new Set([...allowedScopes, ...extraScopes]);
  const result: FilterResult = { sent: [], skipped: [] };

  for (const dep of deps) {
    const scope = dep.name.startsWith('@') ? dep.name.split('/')[0]! : null;
    if (scope && !allowed.has(scope)) {
      result.skipped.push({ ...dep, reason: 'scope-not-allowed' });
    } else if (!isRegistryRange(dep.range)) {
      // git, file, link, workspace and URL specs can reveal internal hosts and paths.
      result.skipped.push({ ...dep, reason: 'non-registry' });
    } else {
      result.sent.push(dep);
    }
  }
  return result;
}

function isRegistryRange(range: string): boolean {
  return semver.validRange(range) !== null || distTag.test(range);
}

export const reportRequestSchema = z.object({
  need: z.string().trim().min(1).max(500),
  framework: z.enum(frameworks),
  dependencies: z.array(dependencySchema).max(200).optional(),
});
export type ReportRequest = z.infer<typeof reportRequestSchema>;

// Each flag is turned on by FEATURE_<NAME>=on on the server; most can also be a list of
// logins (see server/src/features.ts).
export const features = ['report-links', 'accounts', 'gitlab', 'mcp', 'chat', 'watch'] as const;
export type Feature = (typeof features)[number];

/** GET /api/features */
export interface FeaturesResponse {
  /** The flags on for this caller. */
  enabled: Feature[];
  /** Sign-in works (accounts on, or a list of logins): /signin is shown even without a button. */
  signIn: boolean;
  /** Sign-in with GitLab works (gitlab on, or a list of logins), even without a button. */
  gitlabSignIn?: true;
}

/** GET /api/keys: one of the user's API keys for the MCP endpoint, never the key itself. */
export interface ApiKey {
  id: string;
  name: string;
  createdAt: string;
}

/** POST /api/keys: the new key, the only time it is shown. */
export interface CreatedApiKey extends ApiKey {
  key: string;
}

/** Where an account can come from. */
export type Provider = 'github' | 'gitlab';

/** GET /api/me: the signed-in user, from GitHub or GitLab; null when nobody is signed in. */
export interface Me {
  id: string;
  name: string;
  /** The GitHub login when the account has one, else the GitLab login. */
  login: string;
  image: string | null;
  email: string;
  /** The providers the user has signed in with; the login belongs to the first. */
  providers: Provider[];
}

/** Points at one fetched data field; the server checks it exists for the report. */
export interface EvidenceRef {
  package: string;
  field: string;
  source: string;
  /** The web page where a person can see the same data. */
  url: string;
  fetchedAt: string;
}

export interface Claim {
  text: string;
  evidence: EvidenceRef[];
}

export interface RankedCandidate {
  rank: number;
  name: string;
  version: string;
  /** The GitHub repository page, or null when the npm metadata names none. */
  repository: string | null;
  /** The npm description, shown as written (no AI), or null when there is none. */
  description: string | null;
  pros: Claim[];
  cons: Claim[];
}

export interface RejectedAlternative {
  name: string;
  version: string;
  repository: string | null;
  description: string | null;
  pros: Claim[];
  cons: Claim[];
}

export type CheckStatus = 'ok' | 'warning' | 'danger';

/** A fact without a status (a count or a name) is shown as a neutral row. */
export interface SecurityCheck extends Claim {
  status?: CheckStatus;
}

export interface SecuritySummary {
  name: string;
  version: string;
  license: SecurityCheck;
  vulnerabilities: SecurityCheck;
  maintainers: SecurityCheck;
  dependencyCount: SecurityCheck;
  releaseActivity: SecurityCheck;
  weeklyDownloads: SecurityCheck;
  stars: SecurityCheck;
}

export interface DataSource {
  name: string;
  /** The web page for the data, not the API response it was fetched from. */
  url: string;
  fetchedAt: string;
}

export interface Report {
  need: string;
  framework: Framework;
  generatedAt: string;
  /** Why the rank 1 package suits the need best; null when no package is ranked. */
  summary: Claim | null;
  ranking: RankedCandidate[];
  rejected: RejectedAlternative[];
  security: SecuritySummary[];
  sources: DataSource[];
}

/** From this many days after the fetch, a report warns that releases and vulnerabilities may have changed. */
export const STALE_AFTER_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days since the data was fetched, at the time `now`, and whether that is too old. */
export function dataAge(fetchedAt: string, now: Date): { days: number; stale: boolean } {
  const days = Math.floor((now.getTime() - Date.parse(fetchedAt)) / DAY_MS);
  return { days, stale: days >= STALE_AFTER_DAYS };
}

/** The version of the Report shape above. Bump it on any change, and add a converter on the server. */
export const REPORT_SCHEMA_VERSION = 1;

/** A saved report as its creator or owner sees it. */
export interface SavedReport {
  id: string;
  /** When the report is deleted (ISO date). */
  expiresAt: string;
  /** The id in the share link, or null while there is none. */
  shareId: string | null;
  /** A signed-in user's report: private, at /reports/:id, its link can be revoked. */
  owned: boolean;
}

/** POST /api/report: the report, and where it was saved; saved is null when nothing was saved. */
export interface ReportResponse {
  report: Report;
  saved: SavedReport | null;
}

/** One version of a saved report, in its version list. */
export interface ReportVersion {
  version: number;
  source: 'pipeline' | 'refresh' | 'chat' | 'agent' | 'watch';
  createdAt: string;
}

/** GET /api/reports/:id: the owner's report, latest version or the one asked for. */
export interface OwnedReport extends SavedReport {
  report: Report;
  /** The version shown. */
  version: number;
  /** Every version, oldest first. */
  versions: ReportVersion[];
  /** Saved with an older schema that could not be converted: shown as saved, read-only. */
  olderFormat: boolean;
}

/** One message of the chat about a saved report; evidence and answered are set on replies only. */
export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  evidence: EvidenceRef[] | null;
  /** False when the data did not answer the question. */
  answered: boolean | null;
  createdAt: string;
}

/** GET /api/reports: one of the signed-in user's reports, in the list. */
export interface ReportSummary {
  id: string;
  need: string;
  framework: Framework;
  /** When its latest version was made (ISO date). */
  updatedAt: string;
  versionCount: number;
  /** It has a share link. */
  shared: boolean;
  /** While the watch flag is on for the user: the watch is on for this report. */
  watched?: boolean;
  /** While the watch flag is on for the user: a watch proposal waits for approval. */
  proposal?: boolean;
}

/** The fetched facts a watch finding shows, with where and when they were fetched. */
export interface WatchFindingFacts {
  source: string;
  page: string;
  fetchedAt: string;
  /** OSV's severity of a vulnerability, or null when OSV gives none. */
  severity?: string | null;
  summary?: string;
  deprecated?: string;
  latestReleaseDate?: string;
  /**
   * Whether the package's latest version still has it; absent when that lookup failed. For a
   * vulnerability, `added` counts the high, critical or severity-less vulnerabilities OSV lists for
   * the latest version and not for the recorded one; absent on findings raised before it was kept.
   */
  latest?: { version: string; stillHas: boolean; added?: number };
}

export interface WatchFinding {
  id: number;
  package: string;
  version: string;
  kind: 'vulnerability' | 'deprecation' | 'no_release';
  /** The OSV id of a vulnerability, or the kind. */
  key: string;
  facts: WatchFindingFacts;
  /** Found at the first check of a report saved before the watch, not new. */
  alreadyThere: boolean;
  status: 'open' | 'dismissed' | 'closed';
  createdAt: string;
  /** Only on an open finding while a proposal is pending. */
  proposal?: FindingInProposal;
}

/**
 * Whether a pending proposal still has a finding, from the facts stored with it: the version of
 * the package it ranks, or null when it no longer ranks the package.
 */
export interface FindingInProposal {
  version: string | null;
  stillHas: boolean;
}

/** GET /api/reports/:id/watch: the owner's watch of a report. */
export interface WatchState {
  enabled: boolean;
  findings: WatchFinding[];
  proposal: { report: Report; createdAt: string } | null;
}

/** GET /api/s/:shareId: a shared report, read-only. */
export interface SharedReport {
  report: Report;
  expiresAt: string;
  /** Anonymous reports can be deleted from their link; signed-in ones cannot. */
  deletable: boolean;
  olderFormat: boolean;
}

/** One UTC day of a signed-in user's AI usage. */
export interface UsageDay {
  /** YYYY-MM-DD, UTC. */
  day: string;
  /** Reports and refreshes run that day. */
  reports: number;
  /** Prompt and completion tokens together. */
  tokens: number;
}

/**
 * GET /api/usage: the last 30 UTC days with usage, newest first, and today's reports against
 * the daily cap. No cost: that is the operator's, not something the user pays.
 */
export interface UsageResponse {
  days: UsageDay[];
  todayReports: number;
  /** Reports per UTC day. */
  dailyCap: number;
  /** Chat turns today, counted apart from reports. */
  todayChatTurns: number;
  /** Chat turns per UTC day. */
  chatDailyCap: number;
}
