import { type Feature, features } from 'shared';

// true: on for everyone; false: off; a list: on only for signed-in users with those GitHub logins
// (GitLab logins for gitlab, whose list is checked only at sign-in, in auth.ts).
export type FlagValue = boolean | string[];
export type Flags = Record<Feature, FlagValue>;

// FEATURE_<NAME>=on turns a flag on; unset, empty or off leaves it off, so production stays off
// unless a flag is set on purpose. Local development turns them on in .env. Any other value of
// FEATURE_ACCOUNTS, FEATURE_MCP, FEATURE_CHAT or FEATURE_WATCH is a comma-separated list of logins, so the feature can be tried
// on the live URL by a few users first, and of FEATURE_GITLAB a list of GitLab logins; any other value of other flags leaves them off.
// createApp() registers a flagged route only when its flag is not off, so while it is off the
// route does not exist and gets the same 404 as any unknown path, however it is mounted.
const LOGIN_LISTS: readonly Feature[] = ['accounts', 'gitlab', 'mcp', 'chat', 'watch'];

export function readFlags(env: Record<string, string | undefined>): Flags {
  const flags = Object.fromEntries(
    features.map((name) => {
      const value = env[`FEATURE_${name.toUpperCase().replaceAll('-', '_')}`] ?? '';
      if (value === 'on') return [name, true];
      if (!LOGIN_LISTS.includes(name) || value === '' || value === 'off') return [name, false];
      return [name, value.split(',').map((login) => login.trim().toLowerCase())];
    }),
  ) as Flags;
  // A list of GitHub logins says nothing about a GitLab user, so gitlab needs accounts on for all.
  return { ...flags, gitlab: flags.accounts === true && flags.gitlab };
}

export function isOn(value: FlagValue, login?: string) {
  return Array.isArray(value) ? !!login && value.includes(login.toLowerCase()) : value;
}

export function enabledFor(flags: Flags, login?: string): Feature[] {
  // The login is the GitHub one, so it is never looked up in the list of GitLab logins.
  return features.filter((name) => isOn(flags[name], name === 'gitlab' ? undefined : login));
}
