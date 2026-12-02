import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { OwnedReport, Report } from 'shared';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { db, openDatabase } from './db/client.js';
import { claim, comparison, fakeFetch, sourceResponse, usage } from './fixtures.js';
import { AiError } from './openrouter.js';
import { appendVersion, saveReport } from './reports.js';
import { signedInUser } from './testUsers.js';
import { runTool, ToolError, tools, type ToolContext } from './tools.js';

const context: ToolContext = { userId: 'user-1', reportId: null, versionSource: 'chat' };

// The whole fixture report's outside calls. Like the registry, /<name>/<version> answers for
// `latest` and the fixture version 6.0.0 and is 404 for any other version or range, and for
// `missing`.
function stubFetch(missing = 'no-such-package') {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    // A scoped name has two parts, so /@scope/name alone is the package document, not a version.
    const path = url.match(/^https:\/\/registry\.npmjs\.org\/(@[^/]+\/[^/]+|[^@/][^/]*)\/([^/]+)$/);
    if (!path) return fakeFetch(url, init);
    const [, name, version] = path;
    if (name === missing || !['latest', '6.0.0'].includes(version!)) {
      return Response.json('Not Found', { status: 404 });
    }
    return Response.json({ name, version: '6.0.0' });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'memory');
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-that-is-long-enough-0123456789');
  vi.stubEnv('GITHUB_CLIENT_ID', 'client-id');
  vi.stubEnv('GITHUB_CLIENT_SECRET', 'client-secret');
  await openDatabase();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await db().execute(sql`delete from reports`);
  await db().execute(sql`delete from "user"`);
});

const request = { need: 'format dates', framework: 'React' as const };

// A saved report of the given user with versions 1 and 2, whose report says which one it is.
async function savedReport(userId: string) {
  const id = randomUUID();
  await saveReport(id, userId, request, { need: 'version 1' } as unknown as Report);
  await appendVersion(id, userId, { need: 'version 2' } as unknown as Report, 'refresh');
  return id;
}

describe('tool set', () => {
  it('has exactly the six tools, each with a description and an input schema', () => {
    expect(Object.keys(tools).sort()).toEqual([
      'checkVulnerabilities',
      'getPackageData',
      'getReport',
      'listReports',
      'saveReportVersion',
      'searchPackages',
    ]);
    for (const [name, tool] of Object.entries(tools)) {
      expect(tool.name).toBe(name);
      expect(tool.description).not.toBe('');
      expect(tool.input.safeParse).toBeTypeOf('function');
    }
  });
});

describe('runTool input', () => {
  it.each([
    ['an unknown tool', 'createReport', { need: 'dates' }],
    ['a missing package name', 'getPackageData', {}],
    ['an extra userId field', 'getPackageData', { name: 'dayjs', userId: 'user-2' }],
    ['a name with a path', 'getPackageData', { name: 'react/../lodash' }],
    ['a name with a fragment', 'checkVulnerabilities', { name: 'react/18.2.0#' }],
  ])('rejects %s before any outside call', async (_case, name, input) => {
    const fetchMock = stubFetch();
    const call = runTool(name, input, context);

    await expect(call).rejects.toBeInstanceOf(ToolError);
    await expect(call).rejects.toMatchObject({ kind: 'input' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('searchPackages', () => {
  it('returns the npm search names that pass the download floor', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          objects: [
            { package: { name: 'dayjs' }, downloads: { weekly: 30_000_000 } },
            { package: { name: 'tiny-dates' }, downloads: { weekly: 10 } },
          ],
        }),
      ),
    );
    await expect(
      runTool('searchPackages', { keywords: 'date formatting' }, context),
    ).resolves.toEqual({ packages: ['dayjs'] });
  });
});

describe('getPackageData', () => {
  it('fetches the latest version when none is given', async () => {
    stubFetch();
    const data = await runTool('getPackageData', { name: '@hookform/resolvers' }, context);

    expect(data).toMatchObject({
      name: '@hookform/resolvers',
      version: '6.0.0',
      npm: { source: 'npm', fetchedAt: expect.any(String), data: expect.any(Object) },
      vulnerabilities: { source: 'OSV' },
    });
  });

  it('fetches the given version without looking up the latest', async () => {
    const fetchMock = stubFetch();
    const data = await runTool(
      'getPackageData',
      { name: '@hookform/resolvers', version: '6.0.0' },
      context,
    );

    expect(data).toMatchObject({ name: '@hookform/resolvers', version: '6.0.0' });
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/latest'))).toBe(false);
  });

  it('fails with not found for a version npm does not have', async () => {
    stubFetch();
    const call = runTool(
      'getPackageData',
      { name: '@hookform/resolvers', version: '0.0.0-nope' },
      context,
    );

    await expect(call).rejects.toMatchObject({ kind: 'not_found' });
    await expect(call).rejects.toThrow('@hookform/resolvers@0.0.0-nope');
  });

  it('fails with not found for a package npm does not know', async () => {
    stubFetch();
    const call = runTool('getPackageData', { name: 'no-such-package' }, context);

    await expect(call).rejects.toMatchObject({ kind: 'not_found' });
    await expect(call).rejects.toThrow('no-such-package');
  });
});

describe('checkVulnerabilities', () => {
  it('returns the OSV group for the latest version', async () => {
    stubFetch();
    const group = await runTool('checkVulnerabilities', { name: '@hookform/resolvers' }, context);

    expect(group).toMatchObject({
      source: 'OSV',
      fetchedAt: expect.any(String),
      data: {
        known: expect.arrayContaining([expect.objectContaining({ id: 'GHSA-29mw-wpgm-hmr9' })]),
      },
    });
  });

  it('fails with not found for a package npm does not know', async () => {
    stubFetch();
    await expect(
      runTool('checkVulnerabilities', { name: 'no-such-package' }, context),
    ).rejects.toMatchObject({ kind: 'not_found' });
  });

  // Without the check, OSV matches nothing and the answer reads as "no known vulnerabilities".
  it.each([
    ['a version npm does not have', '0.0.0-nope'],
    ['a range', '^6.0.0'],
  ])('fails with not found for %s, without asking OSV', async (_case, version) => {
    const fetchMock = stubFetch();
    const call = runTool('checkVulnerabilities', { name: '@hookform/resolvers', version }, context);

    await expect(call).rejects.toMatchObject({ kind: 'not_found' });
    expect(fetchMock.mock.calls.some(([url]) => url.includes('osv.dev'))).toBe(false);
  });
});

describe('listReports', () => {
  it("returns the context user's reports, most recently updated first, and no one else's", async () => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    const older = await savedReport(alice.id);
    const newer = await savedReport(alice.id);
    await savedReport(bob.id);
    // A new version makes the older report the most recently updated.
    await appendVersion(older, alice.id, { need: 'version 3' } as unknown as Report, 'refresh');

    const reports = await runTool('listReports', {}, { ...context, userId: alice.id });

    expect(reports).toEqual([
      expect.objectContaining({ id: older, need: request.need, versionCount: 3, shared: false }),
      expect.objectContaining({ id: newer, versionCount: 2 }),
    ]);
  });

  it('rejects an input that names a user', async () => {
    const call = runTool('listReports', { userId: 'user-2' }, context);

    await expect(call).rejects.toMatchObject({ kind: 'input' });
  });
});

describe('getReport', () => {
  it("returns the owner's latest version with the version list", async () => {
    const alice = await signedInUser('alice');
    const reportId = await savedReport(alice.id);

    const report = await runTool('getReport', { reportId }, { ...context, userId: alice.id });

    expect(report).toMatchObject({ id: reportId, version: 2, report: { need: 'version 2' } });
    expect(report).toHaveProperty('versions', [
      expect.objectContaining({ version: 1, source: 'pipeline' }),
      expect.objectContaining({ version: 2, source: 'refresh' }),
    ]);
  });

  it('returns the version asked for', async () => {
    const alice = await signedInUser('alice');
    const reportId = await savedReport(alice.id);

    await expect(
      runTool('getReport', { reportId, version: 1 }, { ...context, userId: alice.id }),
    ).resolves.toMatchObject({ version: 1, report: { need: 'version 1' } });
  });

  it.each([
    ['owned by another user', async (bobId: string) => savedReport(bobId)],
    [
      'expired',
      async (_bobId: string, aliceId: string) => {
        const id = await savedReport(aliceId);
        await db().execute(sql`update reports set expires_at = now() - interval '1 day'`);
        return id;
      },
    ],
    ['missing', async () => randomUUID()],
  ])('reads a report %s as not found', async (_case, makeReport) => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    const reportId = await makeReport(bob.id, alice.id);

    const call = runTool('getReport', { reportId }, { ...context, userId: alice.id });

    await expect(call).rejects.toMatchObject({ kind: 'not_found', message: 'Report not found' });
  });

  it('rejects an id that is not a uuid as input', async () => {
    await expect(runTool('getReport', { reportId: '1' }, context)).rejects.toMatchObject({
      kind: 'input',
    });
  });

  // Versions are a Postgres integer: a larger number cannot exist and would fail the query.
  it('rejects a version past the integer range as input', async () => {
    const call = runTool('getReport', { reportId: randomUUID(), version: 2_147_483_648 }, context);
    await expect(call).rejects.toMatchObject({ kind: 'input' });
  });
});

describe('saveReportVersion', () => {
  const RESOLVERS = '@hookform/resolvers';

  // A valid comparison of exactly the given packages, all ranked, each citing its own field.
  function comparisonOf(names: string[], field = 'downloads.weekly') {
    return comparison({
      ranking: names.map((name) => ({ name, pros: [claim(field, name)], cons: [] })),
      summary: claim(field, names[0]),
      security: names.map((name) => ({
        name,
        license: 'ok',
        dependencyCount: 'ok',
        releaseActivity: 'ok',
      })),
    });
  }

  // npm knows every name except `missing` (at 6.0.0, the fixture version), sources come from the
  // fixtures, and the comparison call answers with `answer`.
  function stubReport(answer: unknown, missing = 'no-such-package') {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('https://openrouter.ai')) {
        const content = JSON.stringify(answer);
        return Response.json({ provider: 'fixtures', choices: [{ message: { content } }], usage });
      }
      if (url.endsWith('/latest')) {
        const name = decodeURIComponent(url.slice('https://registry.npmjs.org/'.length, -7));
        if (name === missing) return Response.json('Not Found', { status: 404 });
        return Response.json({ name, version: '6.0.0' });
      }
      return sourceResponse(url);
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  const aiCalls = (fetchMock: ReturnType<typeof stubReport>) =>
    fetchMock.mock.calls.filter(([url]) => url.startsWith('https://openrouter.ai'));

  const versionCount = async () =>
    (await db().execute(sql`select count(*)::int as n from report_versions`)).rows[0]!.n;

  it('appends a version comparing exactly the named packages, with the context source', async () => {
    const alice = await signedInUser('alice');
    const reportId = await savedReport(alice.id);
    const fetchMock = stubReport(comparisonOf([RESOLVERS, 'dayjs']));

    const saved = await runTool(
      'saveReportVersion',
      { packages: [RESOLVERS, 'dayjs'] },
      { userId: alice.id, reportId, versionSource: 'chat' },
    );

    expect(saved).toMatchObject({ id: reportId, version: 3 });
    const { report, versions } = saved as OwnedReport;
    expect(report.ranking.map((entry) => entry.name)).toEqual([RESOLVERS, 'dayjs']);
    expect(versions.at(-1)).toMatchObject({ version: 3, source: 'chat' });
    // The comparison is asked with the report's saved need, not anything from the tool input.
    expect(String(aiCalls(fetchMock)[0]![1]!.body)).toContain('format dates');
  });

  it.each([
    ['no packages', []],
    ['6 packages', ['a', 'b', 'c', 'd', 'e', 'f']],
    ['a repeated package', ['dayjs', 'dayjs']],
    // Each resolves to a package the rules would refuse: a repeat, or a version other than latest.
    ['a name with a path to another package', ['lodash', 'react/../lodash']],
    ['a name with a version in it', ['react/18.2.0#']],
  ])('rejects %s as input before any outside call', async (_case, packages) => {
    const alice = await signedInUser('alice');
    const reportId = await savedReport(alice.id);
    const fetchMock = stubReport(comparisonOf(['dayjs']));

    const call = runTool(
      'saveReportVersion',
      { packages },
      { userId: alice.id, reportId, versionSource: 'chat' },
    );

    await expect(call).rejects.toMatchObject({ kind: 'input' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails with not found naming an unknown package, with no AI call and nothing saved', async () => {
    const alice = await signedInUser('alice');
    const reportId = await savedReport(alice.id);
    const fetchMock = stubReport(comparisonOf(['dayjs']));

    const call = runTool(
      'saveReportVersion',
      { packages: ['dayjs', 'no-such-package'] },
      { userId: alice.id, reportId, versionSource: 'chat' },
    );

    await expect(call).rejects.toMatchObject({ kind: 'not_found' });
    await expect(call).rejects.toThrow('no-such-package');
    expect(aiCalls(fetchMock)).toHaveLength(0);
    expect(await versionCount()).toBe(2);
  });

  it.each([
    ['owned by another user', 'bob'],
    ['not set', null],
  ])('fails with not found before any outside call when the report is %s', async (_case, owner) => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    const reportId = owner === 'bob' ? await savedReport(bob.id) : null;
    const fetchMock = stubReport(comparisonOf(['dayjs']));

    const call = runTool(
      'saveReportVersion',
      { packages: ['dayjs'] },
      { userId: alice.id, reportId, versionSource: 'chat' },
    );

    await expect(call).rejects.toMatchObject({ kind: 'not_found', message: 'Report not found' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('saves nothing when the comparison cites a field that was not fetched', async () => {
    const alice = await signedInUser('alice');
    const reportId = await savedReport(alice.id);
    stubReport(comparisonOf(['dayjs'], 'npm.invented'));

    const call = runTool(
      'saveReportVersion',
      { packages: ['dayjs'] },
      { userId: alice.id, reportId, versionSource: 'chat' },
    );

    await expect(call).rejects.toBeInstanceOf(AiError);
    await expect(call).rejects.toThrow(
      'Model cited data that was not fetched: field dayjs npm.invented',
    );
    expect(await versionCount()).toBe(2);
  });
});
