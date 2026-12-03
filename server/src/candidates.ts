import type { Framework, ReportRequest } from 'shared';
import * as z from 'zod';
import { chatJson } from './openrouter.js';
import { tracedFetch, withSpan } from './tracing.js';

export const MAX_CANDIDATES = 5;
const REGISTRY = 'https://registry.npmjs.org';

export interface Candidate {
  name: string;
  version: string;
}

const expansionSchema = z.object({
  keywords: z.array(z.string()),
  packages: z.array(z.string()),
});

const SYSTEM_PROMPT = `You help a developer find npm packages for a need.
Return up to 3 short npm search keyword phrases and up to ${MAX_CANDIDATES} npm package names that
directly address the need, most suitable first. Only name packages you know exist on npm.
If the developer's current dependencies are listed, prefer packages that fit alongside them.`;

function userPrompt({ need, framework, dependencies }: ReportRequest): string {
  const lines = [`Need: ${need}`, `Framework: ${framework}`];
  if (dependencies?.length) {
    lines.push('Current dependencies:', ...dependencies.map((d) => `- ${d.name}@${d.range}`));
  }
  return lines.join('\n');
}

const TIMEOUT_MS = 10_000;

// Without candidates there is no report, so unlike the package data sources an npm failure fails
// the request; the report endpoint maps it to 502.
export class NpmError extends Error {}

async function fetchJson(url: string): Promise<unknown> {
  const res = await tracedFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(
    (error: unknown) => {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new NpmError(`The npm registry did not answer within ${TIMEOUT_MS / 1000}s`);
      }
      throw error;
    },
  );
  if (res.status === 404) return undefined;
  if (!res.ok) {
    // Without the query: a search's keywords come from the user's need or a chat turn, and this
    // message is logged and shown.
    const { origin, pathname } = new URL(url);
    throw new NpmError(
      `npm registry request failed with status ${res.status}: ${origin}${pathname}`,
    );
  }
  return res.json();
}

interface Latest extends Candidate {
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

// Unknown names (the model may suggest packages that do not exist) resolve to undefined.
export async function resolveLatest(name: string): Promise<Latest | undefined> {
  return resolveVersion(name, 'latest');
}

// An exact version or a tag; the registry answers 404 for a version it does not have and for a
// range, so those resolve to undefined too.
export async function resolveVersion(name: string, version: string): Promise<Latest | undefined> {
  return (await fetchJson(`${REGISTRY}/${name}/${encodeURIComponent(version)}`)) as
    Latest | undefined;
}

// Every little-used package search returned in the evals was weak, new ones included; a package
// the model names is not held to this, since the model already knows it.
const MIN_WEEKLY_DOWNLOADS = 1_000;

export async function searchPackages(keywords: string): Promise<string[]> {
  const url = `${REGISTRY}/-/v1/search?text=${encodeURIComponent(keywords)}&size=${MAX_CANDIDATES}`;
  const data = (await fetchJson(url)) as {
    objects: { package: { name: string }; downloads: { weekly: number } }[];
  };
  return data.objects
    .filter((o) => o.downloads.weekly >= MIN_WEEKLY_DOWNLOADS)
    .map((o) => o.package.name);
}

// The UI framework packages a peer dependency can name, and those each framework allows. A
// required peer outside its list means the package is built for another framework.
const UI_PACKAGES = [
  'react',
  'react-dom',
  'react-native',
  'next',
  'vue',
  'nuxt',
  'svelte',
  '@angular/core',
  'solid-js',
];
const ALLOWED_PEERS: Partial<Record<Framework, string[]>> = {
  React: ['react', 'react-dom'],
  'Next.js': ['next', 'react', 'react-dom'],
  'React Native': ['react-native', 'react'],
  Vue: ['vue'],
  Nuxt: ['nuxt', 'vue'],
  Angular: ['@angular/core'],
  Svelte: ['svelte'],
  Solid: ['solid-js'],
};

function fitsFramework(pkg: Latest, framework: Framework): boolean {
  const allowed = ALLOWED_PEERS[framework] ?? [];
  return Object.keys(pkg.peerDependencies ?? {}).every(
    (peer) =>
      !UI_PACKAGES.includes(peer) ||
      allowed.includes(peer) ||
      pkg.peerDependenciesMeta?.[peer]?.optional === true,
  );
}

// Model-named packages come first because they target the need directly; search results
// fill the remaining slots and catch packages newer than the model's training data.
export async function findCandidates(
  request: ReportRequest,
  signal: AbortSignal,
): Promise<Candidate[]> {
  const { keywords, packages } = await withSpan('query_expansion', {}, () =>
    chatJson('query_expansion', expansionSchema, SYSTEM_PROMPT, userPrompt(request), signal),
  );
  // A package the user already has is not an answer to the need.
  const installed = new Set(request.dependencies?.map((d) => d.name));
  return withSpan('candidate_search', {}, async () => {
    const [named, searched] = await Promise.all([
      Promise.all(packages.slice(0, MAX_CANDIDATES).map(resolveLatest)),
      Promise.all(keywords.slice(0, 3).map(searchPackages)),
    ]);
    const chosen = new Map<string, Candidate>();
    for (const pkg of named) {
      if (pkg && !installed.has(pkg.name)) chosen.set(pkg.name, toCandidate(pkg));
    }
    // A failed lookup fails the report, so none is made for a package that could not be shown.
    if (chosen.size >= MAX_CANDIDATES) return [...chosen.values()];

    const others = [...new Set(searched.flat())].filter(
      (name) => !chosen.has(name) && !installed.has(name),
    );
    // Named packages skip the framework check: some server packages render with React (ink).
    for (const pkg of await Promise.all(others.map(resolveLatest))) {
      if (pkg && fitsFramework(pkg, request.framework)) chosen.set(pkg.name, toCandidate(pkg));
    }
    return [...chosen.values()].slice(0, MAX_CANDIDATES);
  });
}

const toCandidate = ({ name, version }: Latest): Candidate => ({ name, version });
