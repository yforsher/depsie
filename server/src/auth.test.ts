import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';
import { sql } from 'drizzle-orm';
import type { Report } from 'shared';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { signedInUser } from './testUsers.js';
import { db, openDatabase } from './db/client.js';
import { fakeFetch } from './fixtureResponses.js';
import { saveReport } from './reports.js';

const origin = 'http://localhost:3000';
const clientDir = mkdtempSync(join(tmpdir(), 'client-dist-'));
writeFileSync(join(clientDir, 'index.html'), '<div id="root"></div>');

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'memory');
  vi.stubEnv('FEATURE_ACCOUNTS', 'on');
  vi.stubEnv('BETTER_AUTH_URL', origin);
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-that-is-long-enough-0123456789');
  vi.stubEnv('GITHUB_CLIENT_ID', 'client-id');
  vi.stubEnv('GITHUB_CLIENT_SECRET', 'client-secret');
  vi.stubEnv('GITLAB_CLIENT_ID', 'gitlab-client-id');
  vi.stubEnv('GITLAB_CLIENT_SECRET', 'gitlab-client-secret');
  await openDatabase();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await db().execute(sql`delete from "user"`);
  await db().execute(sql`delete from ai_usage`);
});

// GitHub's token endpoint, profile and emails, answered like the real API.
function stubGitHub(profile = { login: 'alice', name: 'Alice' }) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith('https://github.com/login/oauth/access_token')) {
        return Response.json({
          access_token: 'gho_secret',
          token_type: 'bearer',
          scope: 'user:email',
        });
      }
      if (url === 'https://api.github.com/user/emails') {
        return Response.json([
          { email: 'alice@users.noreply.github.com', primary: false, verified: true },
          { email: 'alice@example.com', primary: true, verified: true },
        ]);
      }
      if (url === 'https://api.github.com/user') {
        return Response.json({
          id: 42,
          login: profile.login,
          name: profile.name,
          avatar_url: 'https://avatars.example/a.png',
          email: null,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }),
  );
}

async function signInWithGitHub() {
  const agent = request.agent(createApp(clientDir));
  const start = await agent
    .post('/api/auth/sign-in/social')
    .set('Origin', origin)
    .send({ provider: 'github', callbackURL: '/' });
  const authorize = new URL(start.body.url);
  // From a client IP and a browser, as on Cloud Run, so the test sees what a real sign-in stores.
  const callback = await agent
    .get(`/api/auth/callback/github?code=code&state=${authorize.searchParams.get('state')}`)
    .set('X-Forwarded-For', '203.0.113.7')
    .set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0)');
  return { authorize, callback };
}

// GitLab's token and OpenID Connect userinfo endpoints, answered like the real ones.
function stubGitLab(claims: Record<string, unknown> = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === 'https://gitlab.com/oauth/token') {
        return Response.json({
          access_token: 'glat_secret',
          refresh_token: 'glrt_secret',
          id_token: 'glid_secret',
          token_type: 'Bearer',
          expires_in: 7200,
          scope: 'openid profile email',
        });
      }
      if (url === 'https://gitlab.com/oauth/userinfo') {
        return Response.json({
          sub: '77',
          name: 'Alice Lab',
          nickname: 'alice-lab',
          preferred_username: 'alice-lab',
          email: 'alice@example.com',
          email_verified: true,
          profile: 'https://gitlab.com/alice-lab',
          picture: 'https://gitlab.example/a.png',
          groups: ['secret-group'],
          ...claims,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }),
  );
}

// As the client starts it: a refusal comes back to the page that shows the GitLab button.
function startGitLab(agent: ReturnType<typeof request.agent>) {
  return agent.post('/api/auth/sign-in/social').set('Origin', origin).send({
    provider: 'gitlab',
    callbackURL: '/',
    errorCallbackURL: '/signin?provider=gitlab',
  });
}

async function signInWithGitLab() {
  const agent = request.agent(createApp(clientDir));
  const authorize = new URL((await startGitLab(agent)).body.url);
  const callback = await agent
    .get(`/api/auth/callback/gitlab?code=code&state=${authorize.searchParams.get('state')}`)
    .set('X-Forwarded-For', '203.0.113.7')
    .set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0)');
  return { authorize, callback };
}

async function rows(table: 'user' | 'account' | 'session') {
  return (await db().execute(sql.raw(`select * from "${table}"`))).rows;
}

describe('GET /api/me', () => {
  // 200 with null, not 401: browsers log every 4xx answer as a console error.
  it('returns no user without a session', async () => {
    const response = await request(createApp(clientDir)).get('/api/me');

    expect(response.status).toBe(200);
    expect(response.body).toBeNull();
  });

  it('returns the signed-in user', async () => {
    const { id, cookie } = await signedInUser();
    const response = await request(createApp(clientDir)).get('/api/me').set('Cookie', cookie);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id,
      name: 'Alice',
      login: 'alice',
      image: 'https://avatars.example/a.png',
      email: 'alice@example.com',
      providers: ['github'],
    });
  });

  it('returns the GitLab login of a user who has no GitHub login', async () => {
    const { cookie } = await signedInUser('alice-lab', 'gitlab');
    const response = await request(createApp(clientDir)).get('/api/me').set('Cookie', cookie);

    expect(response.body).toMatchObject({ login: 'alice-lab', providers: ['gitlab'] });
  });

  it('returns the GitHub login and both providers of a user who has used both', async () => {
    const { cookie } = await signedInUser('alice');
    await db().execute(sql`update "user" set gitlab_login = 'alice-lab'`);
    const response = await request(createApp(clientDir)).get('/api/me').set('Cookie', cookie);

    expect(response.body).toMatchObject({ login: 'alice', providers: ['github', 'gitlab'] });
  });
});

describe('session renewal', () => {
  // Better Auth extends a session that is more than a day old when it is read; the browser must get
  // the renewed cookie too, or an active user is signed out 7 days after signing in.
  it('sends the renewed session cookie when an active session is extended', async () => {
    const { cookie } = await signedInUser();
    await db().execute(sql`update session set expires_at = now() + interval '5 days'`);

    const response = await request(createApp(clientDir)).get('/api/me').set('Cookie', cookie);

    const setCookies = [response.headers['set-cookie']].flat();
    expect(setCookies.some((c) => c?.includes('session_token='))).toBe(true);
    const sessions = await db().execute(
      sql`select expires_at > now() + interval '6 days' as extended from session`,
    );
    expect(sessions.rows).toEqual([{ extended: true }]);
  });
});

describe('sign-out', () => {
  it('ends the session', async () => {
    const { cookie } = await signedInUser();
    const app = createApp(clientDir);
    await request(app).post('/api/auth/sign-out').set('Cookie', cookie).set('Origin', origin);

    expect((await request(app).get('/api/me').set('Cookie', cookie)).body).toBeNull();
  });
});

describe('sign-in with GitHub', () => {
  it('asks only for read access to the email addresses', async () => {
    stubGitHub();
    const { authorize } = await signInWithGitHub();

    expect(authorize.origin + authorize.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(authorize.searchParams.get('scope')).toBe('user:email');
  });

  it('stores the profile and verified primary email, and never the GitHub token', async () => {
    stubGitHub();
    await signInWithGitHub();
    const { callback } = await signInWithGitHub();

    expect(callback.status).toBe(302);
    const users = await db().execute(sql`select name, email, image, github_login from "user"`);
    expect(users.rows).toEqual([
      {
        name: 'Alice',
        email: 'alice@example.com',
        image: 'https://avatars.example/a.png',
        github_login: 'alice',
      },
    ]);
    const accounts = await db().execute(
      sql`select account_id, access_token, refresh_token, id_token from account`,
    );
    expect(accounts.rows).toEqual([
      { account_id: '42', access_token: null, refresh_token: null, id_token: null },
    ]);
  });

  it('stores no IP address or browser for the session', async () => {
    stubGitHub();
    await signInWithGitHub();

    const sessions = await db().execute(sql`select ip_address, user_agent from session`);
    expect(sessions.rows).toEqual([{ ip_address: null, user_agent: null }]);
  });

  it('refreshes the stored profile at each sign-in, so a GitHub rename is picked up', async () => {
    stubGitHub();
    await signInWithGitHub();
    stubGitHub({ login: 'alice-renamed', name: 'Alice Renamed' });
    await signInWithGitHub();

    const users = await db().execute(sql`select name, github_login from "user"`);
    expect(users.rows).toEqual([{ name: 'Alice Renamed', github_login: 'alice-renamed' }]);
  });

  it('comes back to the sign-in page when GitHub does not answer', async () => {
    stubGitHub();
    const answer = fetch;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) =>
      String(input instanceof Request ? input.url : input) === 'https://api.github.com/user'
        ? new Response('unavailable', { status: 503 })
        : answer(input, init),
    );

    const { callback } = await signInWithGitHub();

    expect(callback.status).toBe(302);
    expect(callback.headers.location).toMatch(/^\/signin\?error=/);
  });

  it('sets the session in an httpOnly, SameSite=Lax cookie', async () => {
    stubGitHub();
    const { callback } = await signInWithGitHub();

    const session = [callback.headers['set-cookie']]
      .flat()
      .find((cookie) => cookie?.includes('session_token='));
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
  });
});

describe('sign-in with GitLab', () => {
  beforeEach(() => {
    vi.stubEnv('FEATURE_GITLAB', 'on');
  });

  afterEach(() => {
    vi.stubEnv('FEATURE_GITLAB', '');
  });

  it('asks only for the profile and the email address', async () => {
    stubGitLab();
    const { authorize } = await signInWithGitLab();

    expect(authorize.origin + authorize.pathname).toBe('https://gitlab.com/oauth/authorize');
    expect(authorize.searchParams.get('scope')).toBe('openid profile email');
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${origin}/api/auth/callback/gitlab`);
  });

  it('stores the profile and verified email, under the GitLab id', async () => {
    stubGitLab();
    const { callback } = await signInWithGitLab();

    expect(callback.status).toBe(302);
    expect(callback.headers.location).toBe('/');
    expect(await rows('user')).toMatchObject([
      {
        name: 'Alice Lab',
        email: 'alice@example.com',
        image: 'https://gitlab.example/a.png',
        github_login: null,
        gitlab_login: 'alice-lab',
      },
    ]);
    expect(await rows('account')).toMatchObject([{ provider_id: 'gitlab', account_id: '77' }]);
  });

  it('stores no token, group name, IP address or browser, also at a later sign-in', async () => {
    stubGitLab();
    await signInWithGitLab();
    await signInWithGitLab();

    const stored = JSON.stringify([
      await rows('user'),
      await rows('account'),
      await rows('session'),
    ]);
    expect(stored).toContain('alice-lab');
    expect(stored).not.toMatch(/glat_secret|glrt_secret|glid_secret|secret-group/);
    expect(stored).not.toMatch(/203\.0\.113\.7|Mozilla/);
  });

  it('uses the username when the GitLab profile has no name', async () => {
    stubGitLab({ name: '' });
    await signInWithGitLab();

    expect(await rows('user')).toMatchObject([{ name: 'alice-lab' }]);
  });

  it('reaches the same user after a rename on GitLab', async () => {
    stubGitLab();
    await signInWithGitLab();
    stubGitLab({ nickname: 'alice-new', name: 'Alice New' });
    await signInWithGitLab();

    expect(await rows('user')).toMatchObject([{ name: 'Alice New', gitlab_login: 'alice-new' }]);
  });

  it.each([
    ['there is no email', { email: undefined, email_verified: undefined }],
    ['the email is not verified', { email_verified: false }],
    ['GitLab does not say whether it is verified', { email_verified: undefined }],
  ])('is refused when %s, and returns to the GitLab sign-in page', async (_case, claims) => {
    stubGitLab(claims);
    const { callback } = await signInWithGitLab();

    const back = new URL(callback.headers.location!, origin);
    expect(back.pathname).toBe('/signin');
    expect(back.searchParams.get('provider')).toBe('gitlab');
    expect(back.searchParams.get('error')).toBeTruthy();
    for (const table of ['user', 'account', 'session'] as const) {
      expect(await rows(table)).toEqual([]);
    }
  });

  it('comes back to the sign-in page when GitLab does not answer', async () => {
    stubGitLab();
    const answer = fetch;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) =>
      String(input instanceof Request ? input.url : input).endsWith('/userinfo')
        ? new Response('unavailable', { status: 503 })
        : answer(input, init),
    );

    const { callback } = await signInWithGitLab();

    expect(callback.status).toBe(302);
    expect(callback.headers.location).toMatch(/^\/signin\?provider=gitlab&error=/);
  });

  it('lets in only listed GitLab logins, in any case, while gitlab is a list', async () => {
    vi.stubEnv('FEATURE_GITLAB', 'Alice-Lab');
    stubGitLab({ sub: '88', nickname: 'mallory', email: 'mallory@example.com' });
    const refused = await signInWithGitLab();
    expect(refused.callback.headers.location).toContain('error=');
    expect(await rows('user')).toEqual([]);
    expect(await rows('session')).toEqual([]);

    stubGitLab({ nickname: 'ALICE-lab' });
    await signInWithGitLab();
    expect(await rows('user')).toMatchObject([{ gitlab_login: 'ALICE-lab' }]);
  });

  it.each([
    ['gitlab is off', 'on', 'off'],
    ['accounts is a list', 'alice', 'on'],
  ])('cannot start while %s', async (_case, accounts, gitlab) => {
    vi.stubEnv('FEATURE_ACCOUNTS', accounts);
    vi.stubEnv('FEATURE_GITLAB', gitlab);
    const response = await startGitLab(request.agent(createApp(clientDir)));
    vi.stubEnv('FEATURE_ACCOUNTS', 'on');

    expect(response.status).toBe(404);
    expect(response.body.url).toBeUndefined();
  });
});

describe('the same person on GitHub and GitLab', () => {
  beforeEach(() => {
    vi.stubEnv('FEATURE_GITLAB', 'on');
  });

  afterEach(() => {
    vi.stubEnv('FEATURE_GITLAB', '');
  });

  const github = async () => {
    stubGitHub();
    return (await signInWithGitHub()).callback;
  };
  const gitlab = async (claims = {}) => {
    stubGitLab(claims);
    return (await signInWithGitLab()).callback;
  };

  it.each([
    ['GitHub then GitLab', github, gitlab],
    ['GitLab then GitHub', gitlab, github],
  ])(
    'is one user with their reports when the email is the same: %s',
    async (_case, first, second) => {
      await first();
      const [user] = (await rows('user')) as { id: string }[];
      const id = '00000000-0000-4000-8000-000000000001';
      await saveReport(id, user!.id, { need: 'dates', framework: 'React' }, {} as Report);

      const cookie = [(await second()).headers['set-cookie']].flat().join('; ');

      expect(await rows('user')).toMatchObject([
        { id: user!.id, github_login: 'alice', gitlab_login: 'alice-lab' },
      ]);
      expect(await rows('account')).toHaveLength(2);
      const list = await request(createApp(clientDir)).get('/api/reports').set('Cookie', cookie);
      expect(list.body).toMatchObject([{ id, need: 'dates' }]);
    },
  );

  it('is refused, and the existing user left alone, when the GitLab email is not verified', async () => {
    await github();
    const before = [await rows('user'), await rows('account'), await rows('session')];

    const callback = await gitlab({ email_verified: false });

    expect(callback.headers.location).toContain('error=');
    expect([await rows('user'), await rows('account'), await rows('session')]).toEqual(before);
  });

  // The GitLab user then changes their GitLab email to the one of the GitHub user.
  it('comes back to the sign-in page, logging nothing personal, when the new email is taken', async () => {
    await github();
    await gitlab({ email: 'alice@work.example' });
    const ids = ((await rows('user')) as { id: string }[]).map((user) => user.id);
    const output: unknown[][] = [];
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => void output.push(args));
    }

    const callback = await gitlab({ email: 'alice@example.com' });
    vi.restoreAllMocks();

    const logged = inspect(output, { depth: 10 });
    for (const personal of ['alice@example.com', 'alice-lab', 'Alice Lab', ...ids]) {
      expect(logged).not.toContain(personal);
    }
    expect(callback.status).toBe(302);
    expect(callback.headers.location).toMatch(/^\/signin\?provider=gitlab&error=/);
  });

  it('is two users when the emails differ', async () => {
    await github();
    await gitlab({ email: 'alice@work.example' });

    expect(await rows('user')).toHaveLength(2);
  });
});

describe('a user who signed up with GitLab', () => {
  it('has a GitLab login and no GitHub login', async () => {
    await signedInUser('alice', 'gitlab');

    const users = await db().execute(sql`select github_login, gitlab_login from "user"`);
    expect(users.rows).toEqual([{ github_login: null, gitlab_login: 'alice' }]);
  });

  it('gets nothing from a list of GitHub logins that holds the same login', async () => {
    const { cookie } = await signedInUser('alice', 'gitlab');
    vi.stubEnv('FEATURE_CHAT', 'alice');
    const app = createApp(clientDir);
    vi.stubEnv('FEATURE_CHAT', '');

    const features = await request(app).get('/api/features').set('Cookie', cookie);
    expect(features.body.enabled).not.toContain('chat');
    const id = '00000000-0000-4000-8000-000000000001';
    const chat = await request(app).get(`/api/reports/${id}/chat`).set('Cookie', cookie);
    expect(chat.body).toEqual((await request(app).get('/api/unknown')).body);
    expect(chat.status).toBe(404);
  });

  it('can delete the account, leaving no row', async () => {
    vi.stubEnv('FEATURE_GITLAB', 'on');
    stubGitLab();
    const { callback } = await signInWithGitLab();
    vi.stubEnv('FEATURE_GITLAB', '');

    const response = await request(createApp(clientDir))
      .post('/api/auth/delete-user')
      .set('Cookie', [callback.headers['set-cookie']].flat().join('; '))
      .set('Origin', origin)
      .send({});

    expect(response.status).toBe(200);
    for (const table of ['user', 'account', 'session'] as const) {
      expect(await rows(table)).toEqual([]);
    }
  });
});

describe('delete account', () => {
  async function addUsage(userId: string) {
    await db().execute(
      sql`insert into ai_usage (user_id, source, model, prompt_tokens, completion_tokens, cost)
          values (${userId}, 'comparison', 'm', 1, 1, 0.001)`,
    );
  }

  async function count(table: string, userId: string) {
    const column = table === 'user' ? 'id' : 'user_id';
    const result = await db().execute(
      sql.raw(`select count(*)::int as n from "${table}" where ${column} = '${userId}'`),
    );
    return (result.rows[0] as { n: number }).n;
  }

  it("removes the user and every row of theirs, keeps other users' rows, and ends the session", async () => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    await addUsage(alice.id);
    await addUsage(bob.id);
    const app = createApp(clientDir);

    const response = await request(app)
      .post('/api/auth/delete-user')
      .set('Cookie', alice.cookie)
      .set('Origin', origin)
      .send({});

    expect(response.status).toBe(200);
    for (const table of ['user', 'session', 'ai_usage']) {
      expect(await count(table, alice.id)).toBe(0);
      expect(await count(table, bob.id)).toBe(1);
    }
    expect((await request(app).get('/api/me').set('Cookie', alice.cookie)).body).toBeNull();
    expect((await request(app).get('/api/me').set('Cookie', bob.cookie)).status).toBe(200);
  });
});

describe('limits for signed-in users', () => {
  const invalid = { need: '', framework: 'React' };
  const valid = { need: 'validate forms', framework: 'React' };

  // `count` reports run today by the user, or anonymously: one query expansion call each.
  async function reportsRun(userId: string | null, count: number) {
    await db().execute(
      sql`insert into ai_usage (user_id, source, model, prompt_tokens, completion_tokens, cost)
          select ${userId}, 'query_expansion', 'm', 1, 1, 0.001 from generate_series(1, ${count})`,
    );
  }

  it('counts reports per user, so two users on one IP get 10 each', async () => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    const app = createApp(clientDir);
    const post = (cookie: string) =>
      request(app).post('/api/report').set('Cookie', cookie).send(invalid);

    for (let i = 0; i < 10; i++) {
      expect((await post(alice.cookie)).status).toBe(400);
      expect((await post(bob.cookie)).status).toBe(400);
    }
    expect((await post(alice.cookie)).status).toBe(429);
  });

  it('does not count signed-in users toward the per-IP daily limit of anonymous reports', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const alice = await signedInUser('alice');
    const app = createApp(clientDir);
    for (let i = 0; i < 10; i++) {
      expect((await request(app).post('/api/report').send(invalid)).status).toBe(400);
    }
    // Past the hourly window: the IP has used its anonymous reports for the day.
    vi.setSystemTime(Date.now() + 61 * 60 * 1000);
    expect((await request(app).post('/api/report').send(invalid)).status).toBe(429);

    const response = await request(app)
      .post('/api/report')
      .set('Cookie', alice.cookie)
      .send(invalid);
    expect(response.status).toBe(400);
  });

  it('refuses a user who has run 10 reports today, without blocking other users', async () => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    await reportsRun(alice.id, 10);
    await reportsRun(bob.id, 9);
    await reportsRun(null, 400);
    const app = createApp(clientDir);

    const refused = await request(app).post('/api/report').set('Cookie', alice.cookie).send(valid);
    expect(refused.status).toBe(429);
    expect(refused.body.error).toContain('daily');
    const allowed = await request(app).post('/api/report').set('Cookie', bob.cookie).send(valid);
    expect(allowed.status).toBe(200);
  });

  it("records a signed-in user's AI calls with their user", async () => {
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
    const alice = await signedInUser('alice');
    await request(createApp(clientDir)).post('/api/report').set('Cookie', alice.cookie).send(valid);

    await vi.waitFor(async () => {
      const rows = await db().execute(sql`select user_id, source from ai_usage order by id`);
      expect(rows.rows).toEqual([
        { user_id: alice.id, source: 'query_expansion' },
        { user_id: alice.id, source: 'comparison' },
      ]);
    });
  });
});

describe('GET /api/usage', () => {
  // The UTC day `daysAgo` days before today, as ai_usage stores it.
  const utcDay = (daysAgo: number) =>
    new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  async function call(userId: string | null, source: string, daysAgo: number, cost: number) {
    await db().execute(
      sql`insert into ai_usage (user_id, source, model, prompt_tokens, completion_tokens, cost, day)
          values (${userId}, ${source}, 'm', 100, 50, ${cost}, ${utcDay(daysAgo)})`,
    );
  }

  it("returns the user's reports and tokens per day, newest first, with today's reports and the cap, and no cost", async () => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    // Today one report, yesterday two (each a query expansion and a comparison).
    await call(alice.id, 'query_expansion', 0, 0.001);
    await call(alice.id, 'comparison', 0, 0.002);
    for (let i = 0; i < 2; i++) {
      await call(alice.id, 'query_expansion', 1, 0.001);
      await call(alice.id, 'comparison', 1, 0.002);
    }
    // Not counted: another user, anonymous use, and a day older than 30 days.
    await call(bob.id, 'query_expansion', 0, 0.1);
    await call(null, 'query_expansion', 0, 0.1);
    await call(alice.id, 'query_expansion', 30, 0.1);

    const response = await request(createApp(clientDir))
      .get('/api/usage')
      .set('Cookie', alice.cookie);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      days: [
        { day: utcDay(0), reports: 1, tokens: 300 },
        { day: utcDay(1), reports: 2, tokens: 600 },
      ],
      todayReports: 1,
      dailyCap: 10,
      todayChatTurns: 0,
      chatDailyCap: 30,
    });
  });

  it('returns no days and no reports today for a user without usage', async () => {
    const alice = await signedInUser('alice');
    const response = await request(createApp(clientDir))
      .get('/api/usage')
      .set('Cookie', alice.cookie);

    expect(response.body).toEqual({
      days: [],
      todayReports: 0,
      dailyCap: 10,
      todayChatTurns: 0,
      chatDailyCap: 30,
    });
  });

  it("counts today's chat turns apart from the reports, and their tokens in the day", async () => {
    const alice = await signedInUser('alice');
    await call(alice.id, 'query_expansion', 0, 0.001);
    for (let i = 0; i < 4; i++) {
      await call(alice.id, 'chat_turn', 0, 0.001);
      await call(alice.id, 'chat_step', 0, 0.001);
    }

    const response = await request(createApp(clientDir))
      .get('/api/usage')
      .set('Cookie', alice.cookie);

    expect(response.body).toMatchObject({
      days: [{ day: utcDay(0), reports: 1, tokens: 1350 }],
      todayReports: 1,
      todayChatTurns: 4,
      chatDailyCap: 30,
    });
  });

  it('is 401 without a session', async () => {
    expect((await request(createApp(clientDir)).get('/api/usage')).status).toBe(401);
  });

  it('is 404 while accounts is off, or not on for the caller', async () => {
    const alice = await signedInUser('alice');
    vi.stubEnv('FEATURE_ACCOUNTS', 'bob');
    const listed = await request(createApp(clientDir))
      .get('/api/usage')
      .set('Cookie', alice.cookie);
    vi.stubEnv('FEATURE_ACCOUNTS', '');
    const off = await request(createApp(clientDir)).get('/api/usage').set('Cookie', alice.cookie);
    vi.stubEnv('FEATURE_ACCOUNTS', 'on');

    expect(listed.status).toBe(404);
    expect(off.status).toBe(404);
  });
});

describe('the accounts flag', () => {
  afterEach(() => {
    vi.stubEnv('FEATURE_ACCOUNTS', 'on');
  });

  it('removes the sign-in and account routes while it is off', async () => {
    vi.stubEnv('FEATURE_ACCOUNTS', '');
    const app = createApp(clientDir);

    expect((await request(app).get('/api/me')).status).toBe(404);
    expect((await request(app).get('/api/auth/ok')).status).toBe(404);
    expect((await request(app).get('/api/features')).body).toEqual({
      enabled: [],
      signIn: false,
    });
  });

  it('works only for listed logins while it is a list', async () => {
    const alice = await signedInUser('alice');
    const mallory = await signedInUser('mallory');
    vi.stubEnv('FEATURE_ACCOUNTS', 'Alice,bob');
    const app = createApp(clientDir);

    expect((await request(app).get('/api/me').set('Cookie', alice.cookie)).status).toBe(200);
    expect((await request(app).get('/api/me').set('Cookie', mallory.cookie)).status).toBe(404);
    expect((await request(app).get('/api/me')).status).toBe(404);
  });

  it('lists accounts only for a listed user, and reports that sign-in is possible', async () => {
    const alice = await signedInUser('alice');
    vi.stubEnv('FEATURE_ACCOUNTS', 'alice');
    const app = createApp(clientDir);

    const listed = await request(app).get('/api/features').set('Cookie', alice.cookie);
    expect(listed.body).toEqual({ enabled: ['accounts'], signIn: true });
    const anonymous = await request(app).get('/api/features');
    expect(anonymous.body).toEqual({ enabled: [], signIn: true });
  });

  it('lists chat only for a user in its list of logins', async () => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    vi.stubEnv('FEATURE_CHAT', 'alice');
    const app = createApp(clientDir);

    const listed = await request(app).get('/api/features').set('Cookie', alice.cookie);
    expect(listed.body.enabled).toContain('chat');
    const other = await request(app).get('/api/features').set('Cookie', bob.cookie);
    expect(other.body.enabled).not.toContain('chat');
    vi.stubEnv('FEATURE_CHAT', '');
  });

  it('lists watch only for a user in its list of logins', async () => {
    const alice = await signedInUser('alice');
    const bob = await signedInUser('bob');
    vi.stubEnv('FEATURE_WATCH', 'alice');
    const app = createApp(clientDir);

    const listed = await request(app).get('/api/features').set('Cookie', alice.cookie);
    expect(listed.body.enabled).toContain('watch');
    const other = await request(app).get('/api/features').set('Cookie', bob.cookie);
    expect(other.body.enabled).not.toContain('watch');
    vi.stubEnv('FEATURE_WATCH', '');
  });

  it('refuses sign-in for a login that is not listed, creating no user and no session', async () => {
    vi.stubEnv('FEATURE_ACCOUNTS', 'bob');
    stubGitHub();
    const { callback } = await signInWithGitHub();

    expect(callback.status).toBe(302);
    expect((await db().execute(sql`select id from "user"`)).rows).toEqual([]);
    expect((await db().execute(sql`select id from session`)).rows).toEqual([]);
  });
});
