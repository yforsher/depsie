import { afterEach, describe, expect, it, vi } from 'vitest';
import { findCandidates, searchPackages } from './candidates.js';
import { usage } from './fixtures.js';

const request = { need: 'validate forms', framework: 'React' as const };
const signal = new AbortController().signal;

type Latest =
  string | { version: string; peerDependencies?: object; peerDependenciesMeta?: object };
type Hit = string | { name: string; weekly: number };

// Routes each fetch by URL: OpenRouter returns the given expansion, /latest returns the
// version (and peers) for known packages (404 otherwise), and search returns the hits for its
// keywords, each with 50,000 weekly downloads unless given.
function mockFetch(
  expansion: { keywords: string[]; packages: string[] },
  latest: Record<string, Latest>,
  searchHits: Record<string, Hit[]> = {},
) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.startsWith('https://openrouter.ai')) {
      return Response.json({
        choices: [{ message: { content: JSON.stringify(expansion) } }],
        usage,
      });
    }
    const { pathname, searchParams } = new URL(url);
    if (pathname === '/-/v1/search') {
      const hits = searchHits[searchParams.get('text') ?? ''] ?? [];
      return Response.json({
        objects: hits.map((hit) => {
          const { name, weekly } = typeof hit === 'string' ? { name: hit, weekly: 50_000 } : hit;
          return { package: { name, version: '1.0.0' }, downloads: { weekly } };
        }),
      });
    }
    const name = pathname.slice(1, -'/latest'.length);
    const doc = latest[name];
    if (!doc) return Response.json('Not Found', { status: 404 });
    return Response.json(typeof doc === 'string' ? { name, version: doc } : { name, ...doc });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('findCandidates', () => {
  it('resolves model-named packages to their latest versions', async () => {
    mockFetch(
      { keywords: [], packages: ['react-hook-form', '@hookform/resolvers'] },
      { 'react-hook-form': '7.60.0', '@hookform/resolvers': '6.0.0' },
    );
    await expect(findCandidates(request, signal)).resolves.toEqual([
      { name: 'react-hook-form', version: '7.60.0' },
      { name: '@hookform/resolvers', version: '6.0.0' },
    ]);
  });

  it('drops package names that do not exist on npm', async () => {
    mockFetch({ keywords: [], packages: ['formik', 'made-up-package'] }, { formik: '2.4.6' });
    await expect(findCandidates(request, signal)).resolves.toEqual([
      { name: 'formik', version: '2.4.6' },
    ]);
  });

  it('fills remaining slots from search results without duplicates', async () => {
    mockFetch(
      { keywords: ['react form'], packages: ['formik'] },
      { formik: '2.4.6', 'react-final-form': '6.5.9' },
      { 'react form': ['formik', 'react-final-form'] },
    );
    await expect(findCandidates(request, signal)).resolves.toEqual([
      { name: 'formik', version: '2.4.6' },
      { name: 'react-final-form', version: '6.5.9' },
    ]);
  });

  it('returns at most 5 candidates', async () => {
    const packages = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    mockFetch(
      { keywords: ['forms'], packages },
      Object.fromEntries(packages.map((name) => [name, '1.0.0'])),
      { forms: ['h', 'i'] },
    );
    const candidates = await findCandidates(request, signal);
    expect(candidates.map((c) => c.name)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it("leaves out the user's own dependencies, named or searched", async () => {
    mockFetch(
      { keywords: ['react form'], packages: ['zod', '@hookform/resolvers'] },
      {
        zod: '4.6.7',
        '@hookform/resolvers': '6.0.0',
        'react-hook-form': '7.60.0',
        formik: '2.4.6',
      },
      { 'react form': ['react-hook-form', 'formik'] },
    );
    const candidates = await findCandidates(
      {
        ...request,
        dependencies: [
          { name: 'react-hook-form', range: '^7.0.0' },
          { name: 'zod', range: '^4.0.0' },
        ],
      },
      signal,
    );
    expect(candidates.map((c) => c.name)).toEqual(['@hookform/resolvers', 'formik']);
  });

  it('leaves out search results under 1,000 weekly downloads, not named packages', async () => {
    mockFetch(
      { keywords: ['jwt'], packages: ['tiny-jwt'] },
      { 'tiny-jwt': '1.0.0', 'kiss-jwt': '1.0.0', jose: '6.2.18' },
      {
        jwt: [
          { name: 'tiny-jwt', weekly: 200 },
          { name: 'kiss-jwt', weekly: 7 },
          { name: 'jose', weekly: 1_000 },
        ],
      },
    );
    const candidates = await findCandidates(request, signal);
    expect(candidates.map((c) => c.name)).toEqual(['tiny-jwt', 'jose']);
  });

  it.each([
    ['Svelte', { react: '>=18' }, {}, false],
    ['Express', { react: '>=18' }, {}, false],
    ['Next.js', { next: '>=15', react: '>=18', 'react-dom': '>=18' }, {}, true],
    ['Vue', { react: '>=18', vue: '>=3' }, { react: { optional: true } }, true],
    ['Express', { express: '>=5', typescript: '>=5' }, {}, true],
  ] as const)(
    'for %s, a search result with peers %o (meta %o) is kept: %s',
    async (framework, peerDependencies, peerDependenciesMeta, kept) => {
      mockFetch(
        { keywords: ['toast'], packages: [] },
        { 'searched-pkg': { version: '2.0.0', peerDependencies, peerDependenciesMeta } },
        { toast: ['searched-pkg'] },
      );
      const candidates = await findCandidates({ ...request, framework }, signal);
      expect(candidates.map((c) => c.name)).toEqual(kept ? ['searched-pkg'] : []);
    },
  );

  it('keeps a named package whatever its peers, such as ink for a Node.js need', async () => {
    mockFetch(
      { keywords: [], packages: ['ink'] },
      { ink: { version: '8.0.0', peerDependencies: { react: '>=19.3.0' } } },
    );
    const candidates = await findCandidates({ ...request, framework: 'Node.js' }, signal);
    expect(candidates).toEqual([{ name: 'ink', version: '8.0.0' }]);
  });

  it('looks up no search result when the named packages fill every slot', async () => {
    const packages = ['a', 'b', 'c', 'd', 'e'];
    const fetchMock = mockFetch(
      { keywords: ['forms'], packages },
      Object.fromEntries([...packages, 'f'].map((name) => [name, '1.0.0'])),
      { forms: ['f'] },
    );
    await findCandidates(request, signal);
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/f/latest'))).toBe(false);
  });

  it('takes the version of a search result from its latest release', async () => {
    mockFetch({ keywords: ['forms'], packages: [] }, { formik: '2.4.6' }, { forms: ['formik'] });
    await expect(findCandidates(request, signal)).resolves.toEqual([
      { name: 'formik', version: '2.4.6' },
    ]);
  });

  it('returns fewer candidates when the filters leave fewer, without searching again', async () => {
    const fetchMock = mockFetch(
      { keywords: ['toast'], packages: ['svelte-sonner', 'svelte-french-toast'] },
      {
        'svelte-sonner': '1.0.0',
        'svelte-french-toast': '1.0.0',
        'react-hot-toast': { version: '2.6.0', peerDependencies: { react: '>=16' } },
        'toast-kit': '1.0.0',
      },
      { toast: ['react-hot-toast', { name: 'toast-kit', weekly: 12 }] },
    );
    const candidates = await findCandidates({ ...request, framework: 'Svelte' }, signal);

    expect(candidates.map((c) => c.name)).toEqual(['svelte-sonner', 'svelte-french-toast']);
    const searches = fetchMock.mock.calls.filter(([url]) => url.includes('/-/v1/search'));
    expect(searches.map(([url]) => new URL(url).searchParams.get('size'))).toEqual(['5']);
  });

  it('includes dependencies in the prompt', async () => {
    const fetchMock = mockFetch({ keywords: [], packages: [] }, {});
    await findCandidates(
      { ...request, dependencies: [{ name: 'react', range: '^19.0.0' }] },
      signal,
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1]?.body as string);
    expect(body.messages[1].content).toContain('- react@^19.0.0');
  });
});

describe('searchPackages', () => {
  it('returns the search hits with at least 1,000 weekly downloads, without an AI call', async () => {
    const fetchMock = mockFetch(
      { keywords: [], packages: [] },
      {},
      {
        'date formatting': [
          'dayjs',
          { name: 'tiny-dates', weekly: 999 },
          { name: 'luxon', weekly: 1_000 },
        ],
      },
    );
    await expect(searchPackages('date formatting')).resolves.toEqual(['dayjs', 'luxon']);
    expect(fetchMock.mock.calls.some(([url]) => url.startsWith('https://openrouter.ai'))).toBe(
      false,
    );
  });
});
