// One fetcher per outside source. Each returns plain data and throws on any failure;
// packageData.ts turns a failure into an unavailable source instead of a failed request.

import { WATCH_CONCURRENCY } from './limits.js';
import { tracedFetch } from './tracing.js';

const TIMEOUT_MS = 10_000;
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

async function get(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await tracedFetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${url} returned status ${res.status}`);
  return res;
}

async function getJson(url: string, init: RequestInit = {}): Promise<unknown> {
  if (!runCache) return (await get(url, init)).json();
  const key = `${url} ${String(init.body ?? '')}`;
  let answer = runCache.get(key);
  if (!answer) {
    answer = whenFree(async () => (await get(url, init)).json());
    runCache.set(key, answer);
  }
  return answer;
}

// Set only by the watch job, for one run: each call is fetched once and shared by every check and
// investigation of the run, at most WATCH_CONCURRENCY at once. Requests never set it, so their
// package data is never cached.
let runCache: Map<string, Promise<unknown>> | undefined;
let running = 0;
const waiting: (() => void)[] = [];

export function setRunCache(cache: Map<string, Promise<unknown>> | undefined) {
  runCache = cache;
}

async function whenFree<T>(call: () => Promise<T>): Promise<T> {
  if (running >= WATCH_CONCURRENCY) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
  try {
    return await call();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

export const urls = {
  npm: (name: string) => `https://registry.npmjs.org/${name}`,
  downloads: (name: string) => `https://api.npmjs.org/downloads/point/last-week/${name}`,
  dependencies: (name: string, version: string) =>
    `https://api.deps.dev/v3/systems/npm/packages/${encodeURIComponent(name)}/versions/${version}:dependencies`,
  project: (repo: string) =>
    `https://api.deps.dev/v3/projects/${encodeURIComponent(`github.com/${repo}`)}`,
  osv: 'https://api.osv.dev/v1/query',
  github: (repo: string) => `https://api.github.com/repos/${repo}`,
  // The README.md inside the published package, for when npm's metadata has none.
  readme: (name: string, version: string) =>
    `https://cdn.jsdelivr.net/npm/${name}@${version}/README.md`,
};

// The human-readable page for each source's data, which the report links to instead of the
// API response. The npm page also shows weekly downloads.
export const pages = {
  npm: (name: string, version: string) => `https://www.npmjs.com/package/${name}/v/${version}`,
  dependencies: (name: string, version: string) =>
    `https://deps.dev/npm/${encodeURIComponent(name)}/${version}`,
  project: (repo: string) => `https://deps.dev/project/github/${encodeURIComponent(repo)}`,
  osv: (name: string) => `https://osv.dev/list?ecosystem=npm&q=${encodeURIComponent(name)}`,
  github: (repo: string) => `https://github.com/${repo}`,
  readme: (name: string, version: string) =>
    `https://www.jsdelivr.com/package/npm/${name}?version=${version}`,
};

export interface NpmData {
  description: string | null;
  license: string | null;
  maintainers: string[];
  directDependencies: number;
  peerDependencies: Record<string, string>;
  // The package.json "types" or "typings" entry; null when the package declares none.
  types: string | null;
  unpackedSize: number | null;
  deprecated: string | null;
  firstReleaseDate: string;
  versionReleaseDate: string | null;
  releasesLastYear: number;
  // The newest release of any version of the package; null when npm lists none.
  latestReleaseDate: string | null;
  // Empty when npm has none, which happens even when the published files include a README.
  readme: string;
  // "owner/repo" from the repository field, when it points at GitHub.
  githubRepo: string | null;
}

interface Packument {
  description?: string;
  maintainers?: { name: string }[];
  readme?: string;
  time: { created: string } & Record<string, string>;
  versions: Record<string, VersionDoc>;
  repository?: string | { url?: string };
}

interface VersionDoc {
  license?: string;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  types?: string;
  typings?: string;
  deprecated?: string;
  dist?: { unpackedSize?: number };
}

export function parseGithubRepo(repository: Packument['repository']): string | null {
  const url = typeof repository === 'string' ? repository : repository?.url;
  const match = url?.match(/github\.com[/:]([^/]+)\/([^/#]+?)(?:\.git)?(?:[/#]|$)/);
  return match ? `${match[1]}/${match[2]}` : null;
}

// npm sends this text instead of an empty README when a package has none (react-qr-generator).
const NPM_NO_README = 'ERROR: No README data found!';

export async function fetchNpm(name: string, version: string, now: Date): Promise<NpmData> {
  const doc = (await getJson(urls.npm(name))) as Packument;
  const v = doc.versions[version];
  if (!v) throw new Error(`Version ${version} not found in npm metadata for ${name}`);

  const releaseDates = Object.entries(doc.time)
    .filter(([key]) => key in doc.versions)
    .map(([, date]) => date);
  return {
    description: doc.description ?? null,
    license: v.license ?? null,
    maintainers: (doc.maintainers ?? []).map((m) => m.name),
    directDependencies: Object.keys(v.dependencies ?? {}).length,
    peerDependencies: v.peerDependencies ?? {},
    types: v.types ?? v.typings ?? null,
    unpackedSize: v.dist?.unpackedSize ?? null,
    deprecated: v.deprecated ?? null,
    firstReleaseDate: doc.time.created,
    versionReleaseDate: doc.time[version] ?? null,
    releasesLastYear: releaseDates.filter((date) => now.getTime() - Date.parse(date) < YEAR_MS)
      .length,
    latestReleaseDate: releaseDates.sort().at(-1) ?? null,
    readme: doc.readme === NPM_NO_README ? '' : (doc.readme ?? ''),
    githubRepo: parseGithubRepo(doc.repository),
  };
}

export async function fetchReadme(name: string, version: string): Promise<string> {
  return (await get(urls.readme(name, version))).text();
}

export async function fetchWeeklyDownloads(name: string): Promise<number> {
  const data = (await getJson(urls.downloads(name))) as { downloads: number };
  return data.downloads;
}

// Total dependencies, direct and transitive, from the resolved graph (minus the package itself).
export async function fetchDependencyCount(name: string, version: string): Promise<number> {
  const data = (await getJson(urls.dependencies(name, version))) as { nodes: unknown[] };
  return data.nodes.length - 1;
}

export interface ProjectData {
  openIssues: number;
  scorecardScore: number | null;
  scorecardDate: string | null;
}

export async function fetchProject(repo: string): Promise<ProjectData> {
  const data = (await getJson(urls.project(repo))) as {
    openIssuesCount: number;
    scorecard?: { overallScore: number; date: string };
  };
  return {
    openIssues: data.openIssuesCount,
    scorecardScore: data.scorecard?.overallScore ?? null,
    scorecardDate: data.scorecard?.date ?? null,
  };
}

export interface Vulnerability {
  id: string;
  summary: string;
  severity: string | null;
  aliases: string[];
}

export async function fetchVulnerabilities(
  name: string,
  version: string,
): Promise<Vulnerability[]> {
  const data = (await getJson(urls.osv, {
    method: 'POST',
    body: JSON.stringify({ package: { name, ecosystem: 'npm' }, version }),
  })) as {
    vulns?: {
      id: string;
      summary?: string;
      aliases?: string[];
      database_specific?: { severity?: string };
    }[];
  };
  return (data.vulns ?? []).map((v) => ({
    id: v.id,
    summary: v.summary ?? '',
    severity: v.database_specific?.severity ?? null,
    aliases: v.aliases ?? [],
  }));
}

export interface GithubData {
  stars: number;
  lastPush: string;
  archived: boolean;
}

export async function fetchGithub(repo: string): Promise<GithubData> {
  const token = process.env.GITHUB_TOKEN;
  const data = (await getJson(urls.github(repo), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })) as { stargazers_count: number; pushed_at: string; archived: boolean };
  return { stars: data.stargazers_count, lastPush: data.pushed_at, archived: data.archived };
}
