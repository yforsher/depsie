import { testUtils } from 'better-auth/plugins';
import { createAuth } from './auth.js';

// A signed-in user created directly with Better Auth's test helpers: no GitHub round trip.
// Signed up with GitHub unless the provider says GitLab.
export async function signedInUser(login = 'alice', provider: 'github' | 'gitlab' = 'github') {
  const { test } = await createAuth([testUtils()]).$context;
  const user = test.createUser({ name: 'Alice', email: `${login}@example.com` });
  const logins = provider === 'github' ? { githubLogin: login } : { gitlabLogin: login };
  await test.saveUser({ ...user, ...logins, image: 'https://avatars.example/a.png' });
  const { headers } = await test.login({ userId: user.id });
  return { id: user.id, cookie: headers.get('cookie')! };
}
