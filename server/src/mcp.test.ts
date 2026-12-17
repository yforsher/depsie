import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Report } from 'shared';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiKey, revokeApiKey } from './apiKeys.js';
import { createApp } from './app.js';
import { db, openDatabase } from './db/client.js';
import { aiUsage, reports } from './db/schema.js';
import { claim, comparison, fakeFetch, usage } from './fixtures.js';
import {
  DAILY_CAP_REACHED,
  MCP_TOOL_CALLS_PER_HOUR,
  REPORTS_PER_HOUR,
  USER_DAILY_REPORTS,
} from './limits.js';
import { finishedSpans, recordSpans } from './testSpans.js';
import { saveReport } from './reports.js';
import { signedInUser } from './testUsers.js';
import { runTool } from './tools.js';

const clientDir = mkdtempSync(join(tmpdir(), 'client-dist-'));
writeFileSync(join(clientDir, 'index.html'), '<div id="root"></div>');
const spans = recordSpans();

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'memory');
  vi.stubEnv('FEATURE_ACCOUNTS', 'on');
  vi.stubEnv('FEATURE_MCP', 'on');
  vi.stubEnv('BETTER_AUTH_URL', 'http://localhost:3000');
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-that-is-long-enough-0123456789');
  vi.stubEnv('GITHUB_CLIENT_ID', 'client-id');
  vi.stubEnv('GITHUB_CLIENT_SECRET', 'client-secret');
  await openDatabase();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.stubEnv('FEATURE_MCP', 'on');
  await db().execute(sql`delete from reports`);
  await db().execute(sql`delete from "user"`);
});

// Every outside call answered by the fixtures, as in tools.test.ts: the registry knows `latest`
// and 6.0.0 of every package. A comparison answer given replaces the fixtures' valid one.
function stubFetch(comparisonAnswer?: object) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (comparisonAnswer && url.startsWith('https://openrouter.ai')) {
      const body = JSON.parse(init!.body as string);
      if (body.response_format.json_schema.name === 'comparison') {
        const content = JSON.stringify(comparisonAnswer);
        return Response.json({ provider: 'fixtures', choices: [{ message: { content } }], usage });
      }
    }
    // The fixtures have no npm search answer: one popular result, as in tools.test.ts.
    if (url.startsWith('https://registry.npmjs.org/-/v1/search')) {
      return Response.json({
        objects: [{ package: { name: 'dayjs' }, downloads: { weekly: 30_000_000 } }],
      });
    }
    const path = url.match(/^https:\/\/registry\.npmjs\.org\/(@[^/]+\/[^/]+|[^@/][^/]*)\/([^/]+)$/);
    if (!path) return fakeFetch(url, init);
    const [, name, version] = path;
    if (!['latest', '6.0.0'].includes(version!)) return Response.json('Not Found', { status: 404 });
    return Response.json({ name, version: '6.0.0' });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

// A signed-in user with an API key.
async function userWithKey(login = 'alice', provider: 'github' | 'gitlab' = 'github') {
  const user = await signedInUser(login, provider);
  const { id, key } = await createApiKey(user.id, 'test');
  return { ...user, keyId: id, key };
}

// The JSON-RPC answer, whether the server sent it as JSON or as one server-sent event.
function rpcBody(text: string) {
  const data = text
    .split('\n')
    .find((line) => line.startsWith('data: '))
    ?.slice('data: '.length);
  return JSON.parse(data ?? text);
}

// A new app unless one is given: limits in memory belong to one app.
async function rpc(
  key: string | null,
  method: string,
  params: object = {},
  app = createApp(clientDir),
) {
  const call = request(app)
    .post('/api/mcp')
    .set('Accept', 'application/json, text/event-stream')
    .set('Content-Type', 'application/json');
  if (key) call.set('Authorization', `Bearer ${key}`);
  const response = await call
    .buffer(true)
    .parse((res, done) => {
      let text = '';
      res.on('data', (chunk: Buffer) => (text += chunk.toString()));
      res.on('end', () => done(null, text));
    })
    .send({ jsonrpc: '2.0', id: 1, method, params });
  const text = response.body as string;
  // A 401 or 404 is not a JSON-RPC answer.
  return { status: response.status, body: response.ok ? rpcBody(text) : undefined };
}

const callTool = (key: string, name: string, args: object, app?: Express) =>
  rpc(key, 'tools/call', { name, arguments: args }, app);

// A tool result's JSON text.
const resultOf = (body: { result: { content: { text: string }[] } }) =>
  JSON.parse(body.result.content[0]!.text);

describe('MCP authentication', () => {
  it('is 401 without a key, and runs no tool', async () => {
    const fetchMock = stubFetch();

    const response = await rpc(null, 'tools/call', {
      name: 'searchPackages',
      arguments: { keywords: 'dates' },
    });

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is 401 with an unknown or a revoked key', async () => {
    const alice = await userWithKey();
    await revokeApiKey(alice.keyId, alice.id);

    expect((await rpc('depsie_unknown', 'tools/list')).status).toBe(401);
    expect((await rpc(alice.key, 'tools/list')).status).toBe(401);
  });

  it('works for a GitLab user while mcp is on, but not through a list with the same login', async () => {
    const alice = await userWithKey('alice', 'gitlab');
    const on = await rpc(alice.key, 'tools/list');
    vi.stubEnv('FEATURE_MCP', 'alice');
    const listed = await rpc(alice.key, 'tools/list');

    expect(on.status).toBe(200);
    expect(listed.status).toBe(404);
  });

  it("is 404 while mcp is off, or not on for the key's user", async () => {
    const alice = await userWithKey();
    vi.stubEnv('FEATURE_MCP', 'bob');
    const listed = await rpc(alice.key, 'tools/list');
    vi.stubEnv('FEATURE_MCP', '');
    const off = await rpc(alice.key, 'tools/list');

    expect(listed.status).toBe(404);
    expect(off.status).toBe(404);
  });
});

describe('MCP tools', () => {
  it('lists the read tools and createReport, never saveReportVersion', async () => {
    const alice = await userWithKey();

    const { body } = await rpc(alice.key, 'tools/list');

    const names = (body.result.tools as { name: string }[]).map((t) => t.name).sort();
    expect(names).toEqual(
      expect.arrayContaining([
        'checkVulnerabilities',
        'getPackageData',
        'getReport',
        'listReports',
        'searchPackages',
      ]),
    );
    expect(names).not.toContain('saveReportVersion');
  });

  it('treats saveReportVersion as an unknown tool, and fetches nothing', async () => {
    const alice = await userWithKey();
    const fetchMock = stubFetch();

    const { body } = await callTool(alice.key, 'saveReportVersion', { packages: ['dayjs'] });

    expect(JSON.stringify(body)).toMatch(/not found|unknown/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns the same package data as a direct call', async () => {
    const alice = await userWithKey();
    stubFetch();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-02T10:00:00Z'));

    const { body } = await callTool(alice.key, 'getPackageData', { name: 'dayjs' });
    const direct = await runTool(
      'getPackageData',
      { name: 'dayjs' },
      {
        userId: alice.id,
        reportId: null,
        versionSource: 'agent',
      },
    );

    expect(resultOf(body)).toEqual(JSON.parse(JSON.stringify(direct)));
  });

  it('returns a tool error naming the problem for invalid input, with no outside call', async () => {
    const alice = await userWithKey();
    const fetchMock = stubFetch();

    const { body } = await callTool(alice.key, 'getPackageData', {});

    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toMatch(/name/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads another user's report as not found", async () => {
    const alice = await userWithKey('alice');
    const bob = await signedInUser('bob');
    const reportId = randomUUID();
    await saveReport(reportId, bob.id, { need: 'dates', framework: 'React' }, {
      need: 'b',
    } as unknown as Report);

    const { body } = await callTool(alice.key, 'getReport', { reportId });

    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toBe('Report not found');
  });

  it("lists only the key user's reports", async () => {
    const alice = await userWithKey('alice');
    const bob = await signedInUser('bob');
    const own = randomUUID();
    await saveReport(own, alice.id, { need: 'dates', framework: 'React' }, {
      need: 'a',
    } as unknown as Report);
    await saveReport(randomUUID(), bob.id, { need: 'dates', framework: 'React' }, {
      need: 'b',
    } as unknown as Report);

    const { body } = await callTool(alice.key, 'listReports', {});

    expect(resultOf(body).map((r: { id: string }) => r.id)).toEqual([own]);
  });

  it('returns a generic message for an unexpected failure, which could hold the input', async () => {
    const alice = await userWithKey();
    const select = db().select.bind(db());
    vi.spyOn(db(), 'select')
      .mockImplementationOnce(select)
      .mockImplementation(() => {
        throw new Error('query failed with params: secret need');
      });

    const { body } = await callTool(alice.key, 'listReports', {});

    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toBe('Something went wrong. Please try again later.');
  });
});

// The AI calls the fixtures answered, by step.
function aiCalls(fetchMock: ReturnType<typeof stubFetch>) {
  return fetchMock.mock.calls
    .filter(([url]) => url.startsWith('https://openrouter.ai'))
    .map(([, init]) => JSON.parse(init!.body as string));
}

// Today's reports of a user, as the pipeline records them.
async function reportsToday(userId: string, count: number) {
  const rows = Array.from({ length: count }, () => ({
    user_id: userId,
    source: 'query_expansion',
    model: 'm',
    prompt_tokens: 1,
    completion_tokens: 1,
    cost: 0,
  }));
  await db().insert(aiUsage).values(rows);
}

describe('createReport', () => {
  const need = { need: 'validate forms', framework: 'React' };

  it('is listed with the read tools, and saveReportVersion is not', async () => {
    const alice = await userWithKey();

    const { body } = await rpc(alice.key, 'tools/list');

    const names = (body.result.tools as { name: string }[]).map((t) => t.name).sort();
    expect(names).toEqual([
      'checkVulnerabilities',
      'createReport',
      'getPackageData',
      'getReport',
      'listReports',
      'searchPackages',
    ]);
  });

  it("saves the report to the key's user, with its AI usage, and returns its page", async () => {
    const alice = await userWithKey();
    stubFetch();
    const app = createApp(clientDir);

    const { body } = await callTool(alice.key, 'createReport', need, app);
    const result = resultOf(body);
    const history = await request(app).get('/api/reports').set('Cookie', alice.cookie);

    expect(result).toMatchObject({
      id: expect.any(String),
      url: `http://localhost:3000/reports/${result.id}`,
      notSent: [],
      report: { need: 'validate forms' },
    });
    expect(history.body.map((r: { id: string }) => r.id)).toEqual([result.id]);
    await vi.waitFor(async () => {
      const rows = await db().select().from(aiUsage);
      expect(rows).toHaveLength(2);
      for (const row of rows)
        expect(row).toMatchObject({ user_id: alice.id, report_id: result.id });
    });
  });

  it('filters the dependencies on the server before the pipeline sees them', async () => {
    const alice = await userWithKey();
    const fetchMock = stubFetch();
    const dependencies = [
      { name: 'react', range: '^19.0.0' },
      { name: '@acme/internal', range: '^1.0.0' },
      { name: 'tool', range: 'file:../tool' },
    ];

    const { body } = await callTool(alice.key, 'createReport', { ...need, dependencies });
    const result = resultOf(body);

    expect(result.notSent).toEqual([
      { name: '@acme/internal', range: '^1.0.0', reason: 'scope-not-allowed' },
      { name: 'tool', range: 'file:../tool', reason: 'non-registry' },
    ]);
    const prompts = JSON.stringify(aiCalls(fetchMock));
    expect(prompts).toContain('react');
    expect(prompts).not.toContain('@acme/internal');
    expect(prompts).not.toContain('file:../tool');
    const [saved] = await db().select().from(reports);
    expect(saved!.dependencies).toEqual([{ name: 'react', range: '^19.0.0' }]);
  });

  it('refuses an empty need with no AI call', async () => {
    const alice = await userWithKey();
    const fetchMock = stubFetch();

    const { body } = await callTool(alice.key, 'createReport', { ...need, need: '' });

    expect(body.result.isError).toBe(true);
    expect(aiCalls(fetchMock)).toEqual([]);
    expect(await db().select().from(reports)).toEqual([]);
  });

  it('refuses at the daily cap with no AI call', async () => {
    const alice = await userWithKey();
    await reportsToday(alice.id, USER_DAILY_REPORTS);
    const fetchMock = stubFetch();

    const { body } = await callTool(alice.key, 'createReport', need);

    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toBe(DAILY_CAP_REACHED);
    expect(aiCalls(fetchMock)).toEqual([]);
  });

  it('shares the hourly report limit with the form', async () => {
    const alice = await userWithKey();
    stubFetch();
    const app = createApp(clientDir);
    for (let i = 0; i < REPORTS_PER_HOUR; i++) {
      const { body } = await callTool(alice.key, 'createReport', need, app);
      expect(body.result.isError).toBeUndefined();
    }
    // Clear the day's reports, so only the hourly limit can refuse the next one.
    await db().execute(sql`delete from ai_usage`);

    const form = await request(app).post('/api/report').set('Cookie', alice.cookie).send(need);
    const mcp = await callTool(alice.key, 'createReport', need, app);

    expect(form.status).toBe(429);
    expect(form.body.error).toContain('per hour');
    expect(mcp.body.result.content[0].text).toContain('per hour');
  });

  it('returns the pipeline error and saves nothing when the comparison is rejected', async () => {
    const alice = await userWithKey();
    stubFetch(
      comparison({
        ranking: [{ name: '@hookform/resolvers', pros: [claim('npm.stars')], cons: [] }],
      }),
    );

    const { body } = await callTool(alice.key, 'createReport', need);

    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain(
      'not fetched: field @hookform/resolvers npm.stars',
    );
    expect(await db().select().from(reports)).toEqual([]);
  });

  it('logs why the AI step failed and answers as the form does', async () => {
    const alice = await userWithKey();
    stubFetch(
      comparison({
        ranking: [{ name: '@hookform/resolvers', pros: [claim('npm.stars')], cons: [] }],
      }),
    );
    const logged = vi.spyOn(console, 'log').mockImplementation(() => {});

    const { body } = await callTool(alice.key, 'createReport', need);

    const lines = logged.mock.calls.map(([line]) => String(line));
    expect(lines.some((line) => line.includes('comparison failed: '))).toBe(true);
    expect(lines.some((line) => line.includes('Rejected model output: '))).toBe(true);
    expect(body.result.content[0].text).toMatch(/^The AI step failed: /);
  });
});

describe('tool call limit', () => {
  it('refuses the 61st non-report call in an hour without calling npm, and not for another user', async () => {
    const alice = await userWithKey('alice');
    const bob = await userWithKey('bob');
    const fetchMock = stubFetch();
    const app = createApp(clientDir);
    for (let i = 0; i < MCP_TOOL_CALLS_PER_HOUR; i++) {
      const { body } = await callTool(alice.key, 'searchPackages', { keywords: 'dates' }, app);
      expect(body.result.isError).toBeUndefined();
    }
    const callsBefore = fetchMock.mock.calls.length;

    const over = await callTool(alice.key, 'searchPackages', { keywords: 'dates' }, app);
    const callsAfter = fetchMock.mock.calls.length;
    const other = await callTool(bob.key, 'searchPackages', { keywords: 'dates' }, app);

    expect(over.body.result.isError).toBe(true);
    expect(over.body.result.content[0].text).toContain(`${MCP_TOOL_CALLS_PER_HOUR} per hour`);
    expect(callsAfter).toBe(callsBefore);
    expect(other.body.result.isError).toBeUndefined();
  });

  it('leaves the usage page without reports or tokens', async () => {
    const alice = await userWithKey();
    stubFetch();
    const app = createApp(clientDir);
    for (let i = 0; i < 20; i++)
      await callTool(alice.key, 'getPackageData', { name: 'dayjs' }, app);

    const usagePage = await request(app).get('/api/usage').set('Cookie', alice.cookie);

    expect(usagePage.body).toMatchObject({ days: [], todayReports: 0 });
  });
});

describe('MCP logging', () => {
  it('names the tool and its outcome, and never the input or the key', async () => {
    const alice = await userWithKey();
    stubFetch();
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    spans.reset();

    await callTool(alice.key, 'checkVulnerabilities', { name: 'dayjs' });

    const finished = await finishedSpans(spans);
    const toolSpan = finished.find((s) => s.name === 'mcp.tool')!;
    expect(toolSpan.attributes).toEqual({
      'mcp.tool': 'checkVulnerabilities',
      'mcp.outcome': 'ok',
    });
    const lines = consoleLog.mock.calls.map(([line]) => String(line));
    expect(lines.some((line) => line.includes('mcp tool checkVulnerabilities: ok'))).toBe(true);
    const everything = JSON.stringify([...lines, ...finished.map((s) => s.attributes)]);
    expect(everything).not.toContain(alice.key);
    // The fetch spans under the tool's span hold the public package name in their URL, as every
    // report's do (accepted 2026-12-02); the tool's own span and log line never hold the input.
    const mcpLines = lines.filter((line) => line.includes('mcp'));
    expect(JSON.stringify([...mcpLines, toolSpan.attributes])).not.toContain('dayjs');
  });
});
