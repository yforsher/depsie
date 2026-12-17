import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { enabledFor, readFlags } from './features.js';

describe('readFlags', () => {
  it('turns on a flag whose variable is on', () => {
    expect(readFlags({ FEATURE_ACCOUNTS: 'on' })).toEqual({
      accounts: true,
      'report-links': false,
      mcp: false,
      chat: false,
      watch: false,
      gitlab: false,
    });
  });

  it('maps dashes in the flag name to underscores', () => {
    expect(readFlags({ FEATURE_REPORT_LINKS: 'on' })['report-links']).toBe(true);
  });

  it('leaves a flag off when its variable is unset or empty', () => {
    expect(readFlags({ FEATURE_ACCOUNTS: '' })).toEqual({
      accounts: false,
      'report-links': false,
      mcp: false,
      chat: false,
      watch: false,
      gitlab: false,
    });
  });

  // Not a list with the GitHub user "off": that would turn sign-in on for that account.
  it('turns accounts off with off', () => {
    expect(readFlags({ FEATURE_ACCOUNTS: 'off' }).accounts).toBe(false);
  });

  it('leaves report-links off for any value other than on', () => {
    expect(readFlags({ FEATURE_REPORT_LINKS: 'true' })['report-links']).toBe(false);
  });

  // Intended change: any other value of FEATURE_ACCOUNTS (true included) is now a login list.
  it('reads any other accounts value as a list of logins, lower case', () => {
    expect(readFlags({ FEATURE_ACCOUNTS: 'alice, Bob' }).accounts).toEqual(['alice', 'bob']);
    expect(readFlags({ FEATURE_ACCOUNTS: 'true' }).accounts).toEqual(['true']);
  });

  it('reads mcp as a list of logins too, so it can be tried on the live URL first', () => {
    const flags = readFlags({ FEATURE_MCP: 'alice' });
    expect(flags.mcp).toEqual(['alice']);
    expect(enabledFor(flags, 'alice')).toEqual(['mcp']);
    expect(enabledFor(flags, 'bob')).toEqual([]);
  });

  it('reads chat as on, off or a list of logins', () => {
    expect(readFlags({ FEATURE_CHAT: 'on' }).chat).toBe(true);
    expect(readFlags({}).chat).toBe(false);
    const flags = readFlags({ FEATURE_CHAT: 'alice' });
    expect(enabledFor(flags, 'alice')).toEqual(['chat']);
    expect(enabledFor(flags, 'bob')).toEqual([]);
  });

  it('reads watch as on, off or a list of logins', () => {
    expect(readFlags({ FEATURE_WATCH: 'on' }).watch).toBe(true);
    expect(readFlags({}).watch).toBe(false);
    const flags = readFlags({ FEATURE_WATCH: 'alice' });
    expect(enabledFor(flags, 'alice')).toEqual(['watch']);
    expect(enabledFor(flags, 'bob')).toEqual([]);
  });

  it('reads gitlab as on, off or a list of logins while accounts is on', () => {
    const gitlab = (value?: string) =>
      readFlags({ FEATURE_ACCOUNTS: 'on', FEATURE_GITLAB: value }).gitlab;
    expect(gitlab('on')).toBe(true);
    expect(gitlab('off')).toBe(false);
    expect(gitlab()).toBe(false);
    expect(gitlab('Alice, bob')).toEqual(['alice', 'bob']);
  });

  it('leaves gitlab off unless accounts is on for everyone', () => {
    expect(readFlags({ FEATURE_GITLAB: 'on' }).gitlab).toBe(false);
    expect(readFlags({ FEATURE_ACCOUNTS: 'alice', FEATURE_GITLAB: 'on' }).gitlab).toBe(false);
    expect(readFlags({ FEATURE_ACCOUNTS: 'alice', FEATURE_GITLAB: 'alice' }).gitlab).toBe(false);
  });

  it('still leaves report-links off for a list of logins', () => {
    expect(readFlags({ FEATURE_REPORT_LINKS: 'alice' })['report-links']).toBe(false);
  });
});

describe('enabledFor', () => {
  const flags = readFlags({ FEATURE_ACCOUNTS: 'alice,Bob', FEATURE_REPORT_LINKS: 'on' });

  it('turns a login list on only for a listed login, without regard to case', () => {
    expect(enabledFor(flags, 'BOB')).toEqual(['report-links', 'accounts']);
    expect(enabledFor(flags, 'mallory')).toEqual(['report-links']);
  });

  it('leaves a login list off when nobody is signed in', () => {
    expect(enabledFor(flags)).toEqual(['report-links']);
  });

  it('lists a flag that is on for everyone', () => {
    expect(enabledFor(readFlags({ FEATURE_ACCOUNTS: 'on' }))).toEqual(['accounts']);
  });

  it('lists gitlab only while it is on for everyone', () => {
    const withGitlab = (value: string) =>
      readFlags({ FEATURE_ACCOUNTS: 'on', FEATURE_GITLAB: value });
    expect(enabledFor(withGitlab('on'))).toEqual(['accounts', 'gitlab']);
    // The list holds GitLab logins; the login given here is the GitHub one, maybe someone else's.
    expect(enabledFor(withGitlab('alice'), 'alice')).toEqual(['accounts']);
  });
});

describe('GET /api/features', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // Flags are read when the app is created, so each test builds its own app.
  it('lists the flags that are on', async () => {
    vi.stubEnv('FEATURE_ACCOUNTS', 'on');
    vi.stubEnv('FEATURE_REPORT_LINKS', 'off');

    const response = await request(createApp('client-dist')).get('/api/features');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ enabled: ['accounts'], signIn: true });
  });

  it('lists no flags when none is on', async () => {
    vi.stubEnv('FEATURE_ACCOUNTS', '');
    vi.stubEnv('FEATURE_REPORT_LINKS', '');

    const response = await request(createApp('client-dist')).get('/api/features');

    expect(response.body).toEqual({ enabled: [], signIn: false });
  });

  it.each(['on', 'alice'])('says GitLab sign-in is possible while gitlab is %s', async (value) => {
    vi.stubEnv('FEATURE_ACCOUNTS', 'on');
    vi.stubEnv('FEATURE_GITLAB', value);

    const response = await request(createApp('client-dist')).get('/api/features');

    expect(response.body.gitlabSignIn).toBe(true);
  });

  it('does not mention GitLab sign-in while gitlab is off', async () => {
    vi.stubEnv('FEATURE_ACCOUNTS', 'on');
    vi.stubEnv('FEATURE_GITLAB', 'off');

    const response = await request(createApp('client-dist')).get('/api/features');

    expect(response.body).not.toHaveProperty('gitlabSignIn');
  });
});
