// Records a watch eval case (pnpm eval:record-watch): a report compared today from given package
// versions, and every outside answer the check and an investigation can ask for, keyed by URL and
// request body. See docs/evals.md.
import { resolveLatest, searchPackages } from 'server/candidates.js';
import { fetchPackageData, type PackageData } from 'server/packageData.js';
import { compareCandidates, REPORT_TIMEOUT_MS } from 'server/report.js';
import { snapshotOf } from 'server/watch/facts.js';
import type { Framework } from 'shared';
import { OPENROUTER, responseKey, type WatchFixture } from './watchEvals.js';

export interface RecordOptions {
  need: string;
  framework: Framework;
  // name@version, as the report ranks them.
  packages: string[];
  // The npm search the agent's searchPackages answers with.
  keywords: string;
  // Packages the agent may name from its own knowledge rather than find by search.
  also: string[];
  // Record the snapshot as before a change: no vulnerability and no deprecation.
  changed: boolean;
  now: Date;
}

export async function recordWatch(options: RecordOptions): Promise<WatchFixture> {
  const responses: WatchFixture['responses'] = {};
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const res = await realFetch(input, init);
    const url = String(input);
    if (!url.startsWith(OPENROUTER)) {
      const text = await res.clone().text();
      responses[responseKey(url, init)] = { status: res.status, body: parsed(text) };
    }
    return res;
  }) as typeof fetch;
  try {
    const candidates = options.packages.map((spec) => {
      const at = spec.lastIndexOf('@');
      return { name: spec.slice(0, at), version: spec.slice(at + 1) };
    });
    const packages = await Promise.all(candidates.map(fetchPackageData));
    const { need, framework } = options;
    // A report made before the change saw none of it, so it still ranks the affected package.
    const report = await compareCandidates(
      { need, framework },
      options.changed ? packages.map(beforeChange) : packages,
      AbortSignal.timeout(REPORT_TIMEOUT_MS),
    );
    const search = await searchPackages(options.keywords);
    // The latest version of every package the agent may look at or choose.
    const asked = new Map(candidates.map((c) => [c.name, new Set([c.version])]));
    for (const name of new Set([...asked.keys(), ...search, ...options.also])) {
      const latest = await resolveLatest(name);
      if (!latest) continue;
      await fetchPackageData(latest);
      asked.set(name, (asked.get(name) ?? new Set()).add(latest.version));
    }
    const snapshot = snapshotOf(report, packages).map((facts) =>
      options.changed ? { ...facts, vulnerabilities: [], deprecated: null } : facts,
    );
    for (const [name, versions] of asked) trimPackument(responses, name, versions);
    return { now: options.now.toISOString(), report, snapshot, search, responses };
  } finally {
    globalThis.fetch = realFetch;
  }
}

function beforeChange(pkg: PackageData): PackageData {
  const { npm, vulnerabilities } = pkg;
  return {
    ...pkg,
    npm: 'data' in npm ? { ...npm, data: { ...npm.data, deprecated: null } } : npm,
    vulnerabilities:
      'data' in vulnerabilities ? { ...vulnerabilities, data: { known: [] } } : vulnerabilities,
  };
}

// A packument lists every version in full, megabytes for a popular package. Only the asked
// versions keep their document; the others stay as empty entries, since the release counts and
// dates are read from `time` among the listed versions. Only the fields fetchNpm reads are kept.
function trimPackument(responses: WatchFixture['responses'], name: string, asked: Set<string>) {
  const recorded = responses[responseKey(`https://registry.npmjs.org/${name}`)];
  if (recorded?.status !== 200) return;
  const doc = recorded.body as Record<string, unknown> & { versions: Record<string, unknown> };
  const versions = Object.fromEntries(
    Object.entries(doc.versions).map(([v, versionDoc]) => [v, asked.has(v) ? versionDoc : {}]),
  );
  const { description, maintainers, readme, time, repository } = doc;
  recorded.body = { description, maintainers, readme, time, versions, repository };
}

// JSON answers are kept as JSON so they can be read and edited; a README stays text.
function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
