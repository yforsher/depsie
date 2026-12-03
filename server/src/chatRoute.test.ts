import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { db, openDatabase } from './db/client.js';
import { aiUsage } from './db/schema.js';
import { fakeFetch } from './fixtureResponses.js';
import { CHAT_TURNS_PER_DAY } from './limits.js';
import { finishedSpans, recordSpans } from './testSpans.js';
import { signedInUser } from './testUsers.js';

const spans = recordSpans();
const clientDir = mkdtempSync(join(tmpdir(), 'client-dist-'));
writeFileSync(join(clientDir, 'index.html'), '<div id="root"></div>');

const QUESTION = 'Does the first one have known vulnerabilities, secretly?';
const ANSWER = 'OSV lists no known vulnerabilities for it, quietly.';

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
  vi.restoreAllMocks();
  spans.reset();
  await db().execute(sql`delete from reports`);
  await db().execute(sql`delete from "user"`);
  await db().execute(sql`delete from ai_usage`);
});

function appWith(chat = 'on') {
  vi.stubEnv('FEATURE_ACCOUNTS', 'on');
  vi.stubEnv('FEATURE_REPORT_LINKS', '');
  vi.stubEnv('FEATURE_CHAT', chat);
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  return createApp(clientDir);
}

async function rows(query: ReturnType<typeof sql>) {
  return (await db().execute(query)).rows;
}

// A saved report of the user, made by the pipeline on fixtures; returns its id and first package.
async function savedReport(app: ReturnType<typeof appWith>, cookie: string) {
  const response = await request(app)
    .post('/api/report')
    .set('Cookie', cookie)
    .send({ need: 'validate forms', framework: 'React' });
  await vi.waitFor(async () => expect(await rows(sql`select id from ai_usage`)).toHaveLength(2));
  await db().delete(aiUsage);
  return {
    id: response.body.saved.id as string,
    pkg: response.body.report.ranking[0].name as string,
  };
}

let callId = 0;
const toolCall = (name: string, input: object) => ({
  id: `call_${++callId}`,
  type: 'function',
  function: { name, arguments: JSON.stringify(input) },
});

// The model's answers for one turn, in order; every other outside call is answered by fixtures.
function modelAnswers(answers: object[][], search = () => Response.json({ objects: [] })) {
  const openRouter = vi.fn(async () =>
    Response.json({
      provider: 'OpenAI',
      choices: [
        { finish_reason: 'tool_calls', message: { content: null, tool_calls: answers.shift() } },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 50, cost: 0.0001 },
    }),
  );
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) =>
      url.startsWith('https://openrouter.ai')
        ? openRouter()
        : // The fixtures have no npm search: the pipeline's fixture names its package.
          url.includes('/-/v1/search')
          ? Promise.resolve(search())
          : fakeFetch(url, init),
    ),
  );
  return openRouter;
}

// The server-sent events of a turn, in order.
function events(text: string) {
  return text
    .trim()
    .split('\n\n')
    .map((block) => {
      const [event, data] = block.split('\n');
      return {
        event: event!.slice('event: '.length),
        data: JSON.parse(data!.slice('data: '.length)),
      };
    });
}

async function chatTurns(userId: string, count: number) {
  await db()
    .insert(aiUsage)
    .values(
      Array.from({ length: count }, () => ({
        user_id: userId,
        source: 'chat_turn',
        model: 'm',
        prompt_tokens: 1,
        completion_tokens: 1,
        cost: 0,
      })),
    );
}

describe('POST /api/reports/:id/chat', () => {
  it('streams a step per tool call, then the reply, and stores both messages', async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const { id, pkg } = await savedReport(app, alice.cookie);
    modelAnswers([
      [toolCall('checkVulnerabilities', { name: pkg })],
      [
        toolCall('reply', {
          text: ANSWER,
          evidence: [{ package: pkg, field: 'vulnerabilities.known' }],
          answered: true,
        }),
      ],
    ]);

    const response = await request(app)
      .post(`/api/reports/${id}/chat`)
      .set('Cookie', alice.cookie)
      .send({ message: QUESTION });

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/event-stream');
    const stream = events(response.text);
    expect(stream.map((e) => e.event)).toEqual(['step', 'reply']);
    expect(stream[0]!.data).toEqual({ tool: 'checkVulnerabilities' });
    expect(stream[1]!.data).toMatchObject({
      role: 'assistant',
      text: ANSWER,
      answered: true,
      evidence: [{ package: pkg, field: 'vulnerabilities.known', source: 'OSV' }],
    });

    const stored = await request(app).get(`/api/reports/${id}/chat`).set('Cookie', alice.cookie);
    expect(stored.body.map((m: { role: string; text: string }) => [m.role, m.text])).toEqual([
      ['user', QUESTION],
      ['assistant', ANSWER],
    ]);
  });

  it("writes the turn's calls to ai_usage with the report id", async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const { id } = await savedReport(app, alice.cookie);
    modelAnswers([
      [toolCall('reply', { text: 'Not in the data.', evidence: [], answered: false })],
    ]);

    await request(app)
      .post(`/api/reports/${id}/chat`)
      .set('Cookie', alice.cookie)
      .send({ message: QUESTION });

    await vi.waitFor(async () =>
      expect(await rows(sql`select source, report_id, user_id from ai_usage`)).toEqual([
        { source: 'chat_turn', report_id: id, user_id: alice.id },
      ]),
    );
  });

  it('streams an error for a rejected reply, stores only the question, and counts the turn', async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const { id } = await savedReport(app, alice.cookie);
    modelAnswers([
      [
        toolCall('reply', {
          text: ANSWER,
          evidence: [{ package: 'left-pad', field: 'npm.license' }],
          answered: true,
        }),
      ],
    ]);

    const response = await request(app)
      .post(`/api/reports/${id}/chat`)
      .set('Cookie', alice.cookie)
      .send({ message: QUESTION });

    expect(events(response.text)).toEqual([
      { event: 'error', data: { error: expect.stringContaining('not fetched') } },
    ]);
    expect(await rows(sql`select role from report_messages`)).toEqual([{ role: 'user' }]);
    await vi.waitFor(async () =>
      expect(await rows(sql`select source from ai_usage`)).toEqual([{ source: 'chat_turn' }]),
    );
  });

  it('refuses a turn at the daily cap with 429 and no AI call, while reports still work', async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const { id } = await savedReport(app, alice.cookie);
    await chatTurns(alice.id, CHAT_TURNS_PER_DAY);
    const openRouter = modelAnswers([]);

    const response = await request(app)
      .post(`/api/reports/${id}/chat`)
      .set('Cookie', alice.cookie)
      .send({ message: QUESTION });

    expect(response.status).toBe(429);
    expect(response.body.error).toContain('chat turns');
    expect(openRouter).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
    const report = await request(app)
      .post('/api/report')
      .set('Cookie', alice.cookie)
      .send({ need: 'validate forms', framework: 'React' });
    expect(report.status).toBe(200);
  });

  it('is 401 without a session', async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const { id } = await savedReport(app, alice.cookie);
    const openRouter = modelAnswers([]);

    const response = await request(app).post(`/api/reports/${id}/chat`).send({ message: QUESTION });

    expect(response.status).toBe(401);
    expect(openRouter).not.toHaveBeenCalled();
  });

  it("is 404 for another user's, a missing, an anonymous and a non-uuid report", async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    const { id } = await savedReport(app, alice.cookie);
    const anonymous = crypto.randomUUID();
    await db().execute(sql`insert into reports (id, need, framework, dependencies, expires_at)
      values (${anonymous}, 'x', 'React', '[]', now() + interval '1 day')`);
    const openRouter = modelAnswers([]);

    for (const target of [id, crypto.randomUUID(), anonymous, 'not-a-uuid']) {
      const response = await request(app)
        .post(`/api/reports/${target}/chat`)
        .set('Cookie', bob.cookie)
        .send({ message: QUESTION });
      expect(response.status).toBe(404);
    }
    expect(
      (await request(app).get(`/api/reports/${id}/chat`).set('Cookie', bob.cookie)).status,
    ).toBe(404);
    expect(openRouter).not.toHaveBeenCalled();
  });

  it('does not exist while chat is off, or for a user not in its list', async () => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    for (const [chat, user] of [
      ['', alice],
      ['alice', bob],
    ] as const) {
      const app = appWith(chat);
      const { id } = await savedReport(app, user.cookie);
      const response = await request(app)
        .post(`/api/reports/${id}/chat`)
        .set('Cookie', user.cookie)
        .send({ message: QUESTION });
      expect(response.status).toBe(404);
    }
  });

  it('is 400 for an empty or too long message', async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const { id } = await savedReport(app, alice.cookie);

    for (const message of ['', 'x'.repeat(2001)]) {
      const response = await request(app)
        .post(`/api/reports/${id}/chat`)
        .set('Cookie', alice.cookie)
        .send({ message });
      expect(response.status).toBe(400);
    }
  });

  it('deletes the messages with the report', async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const { id } = await savedReport(app, alice.cookie);
    modelAnswers([
      [toolCall('reply', { text: 'Not in the data.', evidence: [], answered: false })],
    ]);
    await request(app)
      .post(`/api/reports/${id}/chat`)
      .set('Cookie', alice.cookie)
      .send({ message: QUESTION });

    await request(app).delete(`/api/reports/${id}`).set('Cookie', alice.cookie);

    expect(await rows(sql`select id from report_messages`)).toEqual([]);
  });

  it('logs and traces tool names, counts, tokens and cost, never the message, reply or tool input', async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const { id, pkg } = await savedReport(app, alice.cookie);
    // Only the chat request's spans: drop those of the report made first.
    spans.reset();
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    const searchKeywords = 'hidden-keywords-from-the-model';
    modelAnswers([
      [
        toolCall('searchPackages', { keywords: searchKeywords }),
        toolCall('checkVulnerabilities', { name: pkg }),
      ],
      [toolCall('reply', { text: ANSWER, evidence: [], answered: false })],
    ]);

    await request(app)
      .post(`/api/reports/${id}/chat`)
      .set('Cookie', alice.cookie)
      .send({ message: QUESTION });

    const finished = await finishedSpans(spans);
    const logged = consoleLog.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('chat turn: replied, 2 calls, 2 tools, 300 tokens');
    const toolSpans = finished.filter((s) => s.name === 'chat.tool');
    expect(toolSpans.map((s) => s.attributes['chat.tool'])).toEqual([
      'searchPackages',
      'checkVulnerabilities',
    ]);
    const traced = JSON.stringify(finished.map((s) => s.attributes));
    for (const secret of [QUESTION, ANSWER, searchKeywords]) {
      expect(logged).not.toContain(secret);
      expect(traced).not.toContain(secret);
    }
  });

  it('does not log the search keywords when the npm search fails', async () => {
    const app = appWith();
    const alice = await signedInUser('alice');
    const { id } = await savedReport(app, alice.cookie);
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    const searchKeywords = 'hidden-keywords-from-the-model';
    modelAnswers(
      [[toolCall('searchPackages', { keywords: searchKeywords })]],
      () => new Response('unavailable', { status: 503 }),
    );

    const response = await request(app)
      .post(`/api/reports/${id}/chat`)
      .set('Cookie', alice.cookie)
      .send({ message: QUESTION });

    expect(events(response.text).at(-1)?.event).toBe('error');
    const logged = consoleLog.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('npm registry request failed with status 503');
    expect(logged).not.toContain(searchKeywords);
    expect(response.text).not.toContain(searchKeywords);
  });
});
