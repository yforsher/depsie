import { BaseLlm, type BaseLlmConnection, type LlmRequest, type LlmResponse } from '@google/adk';
import { openDatabase } from 'server/db/client.js';
import { fakeFetch } from 'server/fixtureResponses.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { recordWatch } from './record.js';
import { runWatchCase } from './watchEvals.js';

type Content = LlmRequest['contents'][number];

const NAME = '@hookform/resolvers';
const now = new Date('2026-12-06T04:00:00.000Z');

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'memory');
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
  await openDatabase();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// The source fixtures for every package, and npm search answering one name.
function stubSources() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) =>
      url.includes('/-/v1/search')
        ? Response.json({ objects: [{ package: { name: 'zod' }, downloads: { weekly: 5000 } }] })
        : fakeFetch(url, init),
    ),
  );
}

class ChoosingLlm extends BaseLlm {
  private answered = false;
  constructor() {
    super({ model: 'choosing' });
  }
  async *generateContentAsync(): AsyncGenerator<LlmResponse, void> {
    const call: Content = {
      role: 'model',
      parts: [{ functionCall: { id: 'c1', name: 'choosePackages', args: { packages: [NAME] } } }],
    };
    yield { content: this.answered ? { role: 'model', parts: [{ text: 'done' }] } : call };
    this.answered = true;
  }
  connect(): Promise<BaseLlmConnection> {
    throw new Error('not used');
  }
}

const options = {
  need: 'validate forms',
  framework: 'React' as const,
  packages: [`${NAME}@6.0.0`],
  keywords: 'form validation',
  also: [],
  now,
};

describe('recordWatch', () => {
  it('records the report at the given versions, the search and each answer by URL and body', async () => {
    stubSources();

    const fixture = await recordWatch({ ...options, changed: false });

    expect(fixture.now).toBe(now.toISOString());
    expect(fixture.report.ranking.map((r) => [r.name, r.version])).toEqual([[NAME, '6.0.0']]);
    expect(fixture.search).toEqual(['zod']);
    const keys = Object.keys(fixture.responses);
    expect(keys).toContain(`https://registry.npmjs.org/${NAME} `);
    expect(keys).toContain(
      `https://api.osv.dev/v1/query ${JSON.stringify({ package: { name: NAME, ecosystem: 'npm' }, version: '6.0.0' })}`,
    );
    // The search result's latest version, for the agent's getPackageData.
    expect(keys).toContain('https://registry.npmjs.org/zod/latest ');
    expect(keys.some((key) => key.startsWith('https://openrouter.ai'))).toBe(false);
    expect(fixture.snapshot[0]!.vulnerabilities.length).toBeGreaterThan(0);
  });

  it('records the latest data of extra packages the agent may name itself', async () => {
    stubSources();

    const fixture = await recordWatch({ ...options, changed: false, also: ['undici'] });

    expect(Object.keys(fixture.responses)).toContain('https://registry.npmjs.org/undici/latest ');
  });

  it('compares on the data from before the change when asked, so the report still ranks it', async () => {
    const vulnerability = 'GHSA-29mw-wpgm-hmr9';
    for (const changed of [false, true]) {
      stubSources();
      await recordWatch({ ...options, changed });
      const comparison = vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => String(url).startsWith('https://openrouter.ai'))
        .map(([, init]) => String(init!.body));
      expect(comparison.join()).toContain(changed ? 'npm' : vulnerability);
      if (changed) expect(comparison.join()).not.toContain(vulnerability);
    }
  });

  it('keeps only the asked version documents of a packument, and every release date', async () => {
    stubSources();
    const original = (await (await fakeFetch(`https://registry.npmjs.org/${NAME}`)).json()) as {
      versions: Record<string, object>;
      time: Record<string, string>;
    };

    const fixture = await recordWatch({ ...options, changed: false });

    const doc = fixture.responses[`https://registry.npmjs.org/${NAME} `]!.body as typeof original;
    expect(Object.keys(doc.versions)).toEqual(Object.keys(original.versions));
    expect(doc.time).toEqual(original.time);
    expect(doc.versions['6.0.0']).toEqual(original.versions['6.0.0']);
    const others = Object.entries(doc.versions).filter(([v]) => v !== '6.0.0');
    expect(others.length).toBeGreaterThan(0);
    for (const [, versionDoc] of others) expect(versionDoc).toEqual({});
  });

  it('records a snapshot from before the change when asked, which the check then finds', async () => {
    stubSources();
    const fixture = await recordWatch({ ...options, changed: true });
    expect(fixture.snapshot[0]).toMatchObject({ vulnerabilities: [], deprecated: null });

    const [run] = await runWatchCase(fixture, 1, () => new ChoosingLlm());

    expect(run).toMatchObject({ failedChecks: 0, outcome: 'proposed' });
    expect((run as { findings: number }).findings).toBeGreaterThan(0);
  });
});
