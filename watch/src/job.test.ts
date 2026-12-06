import { BaseLlm, type BaseLlmConnection, type LlmRequest, type LlmResponse } from '@google/adk';
import { sql } from 'drizzle-orm';
import { db, openDatabase } from 'server/db/client.js';
import { readFlags } from 'server/features.js';
import { saveReport } from 'server/reports.js';
import { recordSpans } from 'server/testSpans.js';
import { signedInUser } from 'server/testUsers.js';
import { findWatch, listFindings, setWatch } from 'server/watch/store.js';
import type { Report } from 'shared';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { runCheck, runWatch } from './job.js';

type Content = LlmRequest['contents'][number];

const spans = recordSpans();

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'memory');
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-that-is-long-enough-0123456789');
  vi.stubEnv('GITHUB_CLIENT_ID', 'client-id');
  vi.stubEnv('GITHUB_CLIENT_SECRET', 'client-secret');
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
  vi.stubEnv('GITHUB_TOKEN', 'test-token');
  await openDatabase();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  spans.reset();
  await db().execute(sql`delete from reports`);
  await db().execute(sql`delete from "user"`);
  await db().execute(sql`delete from ai_usage`);
});

const NEED = 'make http requests for the billing service';
const t0 = new Date('2026-12-06T04:00:00Z');

// npm and OSV for axios: version 0.21.1 has a high vulnerability.
function stubRegistry() {
  const fetch = vi.fn(async (url: string) => {
    if (url === 'https://api.osv.dev/v1/query') {
      return Response.json({
        vulns: [{ id: 'GHSA-new', database_specific: { severity: 'HIGH' } }],
      });
    }
    if (url === 'https://registry.npmjs.org/axios/latest') {
      return Response.json({ name: 'axios', version: '0.21.1' });
    }
    if (url === 'https://registry.npmjs.org/axios') {
      return Response.json({
        versions: { '0.21.1': {} },
        time: { created: '2014-08-29T00:00:00.000Z', '0.21.1': '2026-11-01T00:00:00.000Z' },
      });
    }
    return new Response('not found', { status: 404 });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

// A model that answers from a script and counts its calls.
class ScriptedLlm extends BaseLlm {
  static calls = 0;
  constructor(private script: Content[] = []) {
    super({ model: 'scripted' });
  }
  async *generateContentAsync(): AsyncGenerator<LlmResponse, void> {
    ScriptedLlm.calls++;
    yield { content: this.script.shift() ?? { role: 'model', parts: [{ text: 'done' }] } };
  }
  connect(): Promise<BaseLlmConnection> {
    throw new Error('not used');
  }
}

const report = {
  need: NEED,
  framework: 'Node',
  ranking: [{ rank: 1, name: 'axios', version: '0.21.1' }],
} as unknown as Report;

// A watched report saved before the watch: its first check records the snapshot, and the snapshot
// below (with no vulnerability) makes GHSA-new a new finding.
async function watchedReport(login: string, { enabled = true } = {}) {
  const user = await signedInUser(login);
  const id = crypto.randomUUID();
  await saveReport(id, user.id, { need: NEED, framework: 'Node' }, report);
  await setWatch(id, user.id, enabled);
  await db().execute(
    sql`update report_watch set snapshot_version = 1, snapshot = ${JSON.stringify([
      {
        name: 'axios',
        version: '0.21.1',
        vulnerabilities: [],
        deprecated: null,
        latestReleaseDate: '2026-11-01T00:00:00.000Z',
        fetchedAt: '2026-12-01T00:00:00.000Z',
      },
    ])}::jsonb where report_id = ${id}`,
  );
  return { id, userId: user.id };
}

async function investigationRows(count: number, userId: string | null) {
  for (let i = 0; i < count; i++) {
    await db().execute(sql`insert into ai_usage (user_id, source, model, prompt_tokens,
      completion_tokens, cost, day) values (${userId}, 'watch_investigation', 'm', 1, 1, 0,
      ${new Date().toISOString().slice(0, 10)})`);
  }
}

function options(overrides: Partial<Parameters<typeof runWatch>[0]> = {}) {
  ScriptedLlm.calls = 0;
  return {
    flags: readFlags({ FEATURE_ACCOUNTS: 'on', FEATURE_WATCH: 'on' }),
    clock: () => t0,
    deadline: new Date(t0.getTime() + 30 * 60_000),
    model: () => new ScriptedLlm(),
    runTool: () => async () => ({ packages: [] }),
    ...overrides,
  };
}

describe('runWatch', () => {
  it('checks a watched report, raises its new finding and investigates it', async () => {
    stubRegistry();
    const { id, userId } = await watchedReport('alice');

    const summary = await runWatch(options());

    expect(summary).toMatchObject({ checked: 1, findings: 1, failed: 0, investigations: 1 });
    expect((await listFindings(id, userId)).map((f) => f.key)).toEqual(['GHSA-new']);
    expect(ScriptedLlm.calls).toBe(1);
    expect(await findWatch(id, userId)).toMatchObject({ checkedAt: t0, investigatedAt: t0 });
    // Each investigation is its own trace, named with the report id.
    const investigation = spans.getFinishedSpans().find((s) => s.name === 'watch.investigation');
    expect(investigation!.parentSpanContext).toBeUndefined();
    expect(investigation!.attributes['report.id']).toBe(id);
  });

  it('does not check a report whose owner the flag is not on for', async () => {
    const fetch = stubRegistry();
    const { id, userId } = await watchedReport('alice');

    const summary = await runWatch(
      options({ flags: readFlags({ FEATURE_ACCOUNTS: 'on', FEATURE_WATCH: 'bob' }) }),
    );

    expect(summary.checked).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    expect((await findWatch(id, userId))!.checkedAt).toBeNull();
  });

  it('does not check a report whose watch is switched off', async () => {
    const fetch = stubRegistry();
    await watchedReport('alice', { enabled: false });

    expect((await runWatch(options())).checked).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("stores the finding but starts no investigation past the user's daily limit", async () => {
    stubRegistry();
    const { id, userId } = await watchedReport('alice');
    await investigationRows(3, userId);

    const summary = await runWatch(options());

    expect(summary).toMatchObject({ findings: 1, investigations: 0 });
    expect(await listFindings(id, userId)).toHaveLength(1);
    expect(ScriptedLlm.calls).toBe(0);
  });

  it('stores the finding but starts no investigation past the daily limit for all users', async () => {
    stubRegistry();
    const { id, userId } = await watchedReport('alice');
    await investigationRows(100, null);

    const summary = await runWatch(options());

    expect(summary).toMatchObject({ findings: 1, investigations: 0 });
    expect(await listFindings(id, userId)).toHaveLength(1);
  });

  // The job's clock is read before the findings are stored with the database's time, so the run
  // starts on the real clock here.
  it('does not investigate an unchanged report again on a later run', async () => {
    stubRegistry();
    await watchedReport('alice');
    const at = (days: number) => new Date(Date.now() + days * 86_400_000);
    await runWatch(options({ clock: () => at(0), deadline: at(1) }));

    const later = options({ clock: () => at(4), deadline: at(5) });
    const summary = await runWatch(later);

    expect(summary).toMatchObject({ findings: 0, investigations: 0 });
    expect(ScriptedLlm.calls).toBe(0);
  });

  it('investigates a finding held back by a limit on a later run', async () => {
    stubRegistry();
    const { userId } = await watchedReport('alice');
    await investigationRows(3, userId);
    await runWatch(options());
    await db().execute(sql`delete from ai_usage`);

    const t1 = new Date(t0.getTime() + 86_400_000);
    const summary = await runWatch(
      options({ clock: () => t1, deadline: new Date(t1.getTime() + 30 * 60_000) }),
    );

    expect(summary).toMatchObject({ findings: 0, investigations: 1 });
  });

  it('stops at the deadline and takes the unchecked reports first on the next run', async () => {
    stubRegistry();
    const reports = [
      await watchedReport('alice'),
      await watchedReport('bob'),
      await watchedReport('carol'),
    ];
    const late = new Date(t0.getTime() + 31 * 60_000);
    const times = [t0, late];

    const first = await runWatch(options({ clock: () => times.shift() ?? late }));
    const checkedFirst = [];
    for (const r of reports) {
      if ((await findWatch(r.id, r.userId))!.checkedAt) checkedFirst.push(r.id);
    }
    const t1 = new Date(t0.getTime() + 86_400_000);
    const nextTimes = [t1, t1, new Date(t1.getTime() + 31 * 60_000)];
    await runWatch(
      options({
        clock: () => nextTimes.shift() ?? late,
        deadline: new Date(t1.getTime() + 30 * 60_000),
      }),
    );

    expect(first.checked).toBe(1);
    expect(checkedFirst).toHaveLength(1);
    for (const r of reports) {
      const { checkedAt } = (await findWatch(r.id, r.userId))!;
      expect(checkedAt).toEqual(r.id === checkedFirst[0] ? t0 : t1);
    }
  });

  it('logs no need, tool input or user id', async () => {
    stubRegistry();
    const { userId } = await watchedReport('alice');
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line));
    const model = () =>
      new ScriptedLlm([
        {
          role: 'model',
          parts: [
            {
              functionCall: {
                id: 'c1',
                name: 'searchPackages',
                args: { keywords: 'secret words' },
              },
            },
          ],
        },
      ]);

    await runWatch(options({ model }));

    expect(lines.some((line) => line.includes('watch run:'))).toBe(true);
    const all = lines.join('\n');
    expect(all).not.toContain(NEED);
    expect(all).not.toContain('secret words');
    expect(all).not.toContain(userId);
  });
});

describe('runCheck', () => {
  it('checks the setup with no AI call and no write', async () => {
    const fetch = stubRegistry();
    await watchedReport('alice');
    const count = async () =>
      (
        await db().execute(sql`select (select count(*) from ai_usage) + (select count(*) from
        watch_findings) + (select count(*) from report_watch where checked_at is not null)::int as n`)
      ).rows[0];
    const before = await count();

    await runCheck();

    expect(await count()).toEqual(before);
    expect(fetch.mock.calls.some(([url]) => String(url).includes('openrouter'))).toBe(false);
    expect(fetch.mock.calls.some(([url]) => String(url).includes('osv'))).toBe(true);
  });

  it('fails when a secret is missing', async () => {
    stubRegistry();
    vi.stubEnv('GITHUB_TOKEN', '');

    await expect(runCheck()).rejects.toThrow(/GITHUB_TOKEN/);
    vi.stubEnv('GITHUB_TOKEN', 'test-token');
  });
});
