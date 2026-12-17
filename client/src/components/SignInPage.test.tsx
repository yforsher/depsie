import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FeaturesResponse } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { calledUrls, renderAt, stubServer } from '../testRouter.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('/signin', () => {
  it('explains what is read and offers GitHub sign-in while sign-in exists', async () => {
    stubServer({ enabled: [], signIn: true }, null);
    renderAt('/signin');

    expect(await screen.findByRole('heading', { name: 'Sign in to Depsie' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in with GitHub' })).toBeInTheDocument();
    const page = screen.getByRole('main');
    expect(page).toHaveTextContent('Depsie reads your GitHub name, avatar and email address');
    expect(page).toHaveTextContent('It has no access to your repositories');
    expect(page).toHaveTextContent('revoke access at any time in your GitHub settings');
    expect(screen.getByRole('button', { name: 'How your data is handled' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue without an account' })).toHaveAttribute(
      'href',
      '/',
    );
  });

  it('starts the GitHub sign-in on the server', async () => {
    const fetchMock = stubServer({ enabled: [], signIn: true }, null);
    renderAt('/signin');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Sign in with GitHub' }));

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([input]) =>
        String(input instanceof Request ? input.url : input).endsWith('/api/auth/sign-in/social'),
      );
      expect(call).toBeDefined();
    });
  });

  it('disables the button after a click, so a second click starts no second sign-in', async () => {
    const fetchMock = stubServer({ enabled: [], signIn: true }, null);
    renderAt('/signin');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Sign in with GitHub' }));
    const button = screen.getByRole('button', { name: 'Redirecting to GitHub...' });
    expect(button).toBeDisabled();
    await user.click(button);

    await waitFor(() =>
      expect(
        calledUrls(fetchMock).filter((url) => url.endsWith('/api/auth/sign-in/social')),
      ).toHaveLength(1),
    );
  });

  it('says why when GitHub sign-in did not complete', async () => {
    stubServer({ enabled: [], signIn: true }, null);
    renderAt('/signin?error=unable_to_get_user_info');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sign-in with GitHub did not complete. Depsie needs a verified primary email address on your GitHub account.',
    );
  });

  it('turns the button back on and says so when sign-in cannot start', async () => {
    stubServer({ enabled: [], signIn: true }, null, {
      '/api/auth/sign-in/social': () => Response.json({ message: 'Server error' }, { status: 500 }),
    });
    renderAt('/signin');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Sign in with GitHub' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sign-in could not start. Please try again.',
    );
    expect(screen.getByRole('button', { name: 'Sign in with GitHub' })).toBeEnabled();
  });

  it('shows no separate Sign in link on the sign-in page', async () => {
    stubServer({ enabled: ['accounts'], signIn: true }, null);
    const { client } = renderAt('/signin');

    // Once the user is known, the menu has decided what to show.
    await waitFor(() => expect(client.getQueryState(['me'])?.status).toBe('success'));
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
  });

  // Intended change: redirected home instead of showing the home page at /signin.
  it('sends visitors home while sign-in does not exist', async () => {
    stubServer({ enabled: [], signIn: false }, null);
    const { router } = renderAt('/signin');

    expect(await screen.findByLabelText('What do you need?')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(screen.queryByRole('button', { name: 'Sign in with GitHub' })).not.toBeInTheDocument();
  });
});

describe('/signin with GitLab', () => {
  const on: FeaturesResponse = {
    enabled: ['accounts', 'gitlab'],
    signIn: true,
    gitlabSignIn: true,
  };
  // gitlab is a list of logins: possible, but not announced.
  const listed: FeaturesResponse = { enabled: ['accounts'], signIn: true, gitlabSignIn: true };
  const off: FeaturesResponse = { enabled: ['accounts'], signIn: true };
  const gitlabButton = { name: 'Sign in with GitLab' };

  it('offers both providers while gitlab is on, and says what is read from each', async () => {
    stubServer(on, null);
    renderAt('/signin');

    expect(await screen.findByRole('button', gitlabButton)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in with GitHub' })).toBeInTheDocument();
    const page = screen.getByRole('main');
    expect(page).toHaveTextContent('Depsie reads your GitHub or GitLab name, avatar and email');
    expect(page).toHaveTextContent('revoke access at any time in your GitHub or GitLab settings');
  });

  it('shows the button only at the test link while gitlab is a list', async () => {
    stubServer(listed, null);
    const { router } = renderAt('/signin');
    await screen.findByRole('button', { name: 'Sign in with GitHub' });
    expect(screen.getByRole('main')).not.toHaveTextContent('GitLab');

    await act(() => router.navigate({ to: '/signin', search: { provider: 'gitlab' } }));

    expect(await screen.findByRole('button', gitlabButton)).toBeInTheDocument();
  });

  it('does not mention GitLab while gitlab is off, also at the test link', async () => {
    stubServer(off, null);
    renderAt('/signin?provider=gitlab');

    await screen.findByRole('button', { name: 'Sign in with GitHub' });
    expect(screen.getByRole('main')).not.toHaveTextContent('GitLab');
  });

  it('starts the GitLab sign-in, which comes back to the GitLab page when refused', async () => {
    let sent: unknown;
    stubServer(on, null, {
      '/api/auth/sign-in/social': (init) => {
        sent = JSON.parse(String(init?.body));
        return Response.json({});
      },
    });
    renderAt('/signin');

    await userEvent.setup().click(await screen.findByRole('button', gitlabButton));

    await waitFor(() =>
      expect(sent).toMatchObject({
        provider: 'gitlab',
        callbackURL: '/',
        errorCallbackURL: '/signin?provider=gitlab',
      }),
    );
  });

  it('disables both buttons after a click on one', async () => {
    stubServer(on, null);
    renderAt('/signin');

    await userEvent.setup().click(await screen.findByRole('button', gitlabButton));

    expect(screen.getByRole('button', { name: 'Redirecting to GitLab...' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Sign in with GitHub' })).toBeDisabled();
  });

  it('names GitLab when its sign-in did not complete', async () => {
    stubServer(listed, null);
    renderAt('/signin?provider=gitlab&error=unable_to_get_user_info');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Sign-in with GitLab did not complete. Depsie needs a verified primary email address on your GitLab account.',
    );
  });
});

describe('privacy note', () => {
  async function openNote() {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'How your data is handled' }));
    return screen.getByRole('dialog', { name: 'How your data is handled' });
  }

  it('says what is stored for the daily limits', async () => {
    stubServer({ enabled: [], signIn: false }, null);
    renderAt('/');

    expect(await openNote()).toHaveTextContent(
      'The tokens and cost of each AI call are stored with its day (not the time) to enforce the daily limits and to know what the service costs',
    );
  });

  it('describes accounts only while sign-in exists', async () => {
    stubServer({ enabled: [], signIn: false }, null);
    renderAt('/');
    expect(await openNote()).not.toHaveTextContent('Signing in with GitHub');
  });

  it('says how API keys are kept only while mcp is on', async () => {
    stubServer({ enabled: ['accounts', 'mcp'], signIn: true }, null);
    renderAt('/');

    await waitFor(async () =>
      expect(await openNote()).toHaveTextContent(
        'API keys you create for MCP are stored only as a hash, can be revoked at any time and are deleted with your account.',
      ),
    );
  });

  it('says that package names looked up through MCP appear in the traces while mcp is on', async () => {
    stubServer({ enabled: ['accounts', 'mcp'], signIn: true }, null);
    renderAt('/');

    await waitFor(async () =>
      expect(await openNote()).toHaveTextContent(
        "The names of packages your AI agent looks up through MCP appear in the server's traces of those lookups.",
      ),
    );
  });

  it('says how chat messages are kept while chat is on', async () => {
    stubServer({ enabled: ['accounts', 'chat'], signIn: true }, null);
    renderAt('/');

    await waitFor(async () =>
      expect(await openNote()).toHaveTextContent(
        'Chat messages are stored with their report and deleted with it and with your account. Do not paste a package.json or anything private into the chat.',
      ),
    );
  });

  it('says that package names the chat looks up appear in the traces while chat is on', async () => {
    stubServer({ enabled: ['accounts', 'chat'], signIn: true }, null);
    renderAt('/');

    await waitFor(async () =>
      expect(await openNote()).toHaveTextContent(
        "The names of packages the chat looks up appear in the server's traces of those lookups.",
      ),
    );
  });

  it('does not mention the chat while chat is off', async () => {
    stubServer({ enabled: ['accounts'], signIn: true }, null);
    renderAt('/');

    expect(await openNote()).not.toHaveTextContent('Chat messages');
  });

  it('does not mention API keys while mcp is off', async () => {
    stubServer({ enabled: ['accounts'], signIn: true }, null);
    renderAt('/');

    expect(await openNote()).not.toHaveTextContent('API keys');
  });

  it('says no report is stored while both flags are off', async () => {
    stubServer({ enabled: [], signIn: false }, null);
    renderAt('/');
    const note = await openNote();

    expect(note).toHaveTextContent('Nothing you send and no report is stored on our server.');
    expect(note).toHaveTextContent('There are no accounts and no cookies.');
  });

  it('says how long anonymous reports are kept and who can open them while report-links is on', async () => {
    stubServer({ enabled: ['report-links'], signIn: false }, null);
    renderAt('/');

    await waitFor(async () => {
      const note = await openNote();
      expect(note).toHaveTextContent(
        'Each report is stored with what you sent, and deleted 10 days after it was made, or 30 days after it was made once you create a share link.',
      );
      expect(note).toHaveTextContent(
        'Anyone with the link can open the report and delete it. Without a link, it is shown only on this page.',
      );
      expect(note).toHaveTextContent('There are no accounts and no cookies.');
    });
  });

  it('says how signed-in reports are kept, and that the session cookie comes only with sign-in', async () => {
    stubServer({ enabled: ['accounts'], signIn: true }, null);
    renderAt('/');

    await waitFor(async () => {
      const note = await openNote();
      expect(note).toHaveTextContent(
        'Signed in, your reports are stored with your account, private, and deleted 100 days after their latest version.',
      );
      expect(note).toHaveTextContent(
        'You can share one with a link, which anyone can open read-only until you revoke it.',
      );
      expect(note).toHaveTextContent('Without an account, no report is stored.');
      expect(note).toHaveTextContent(
        'sets a session cookie, which sign-in needs to work (plus a short-lived one while sign-in is under way)',
      );
      expect(note).toHaveTextContent(
        'Deleting your account deletes all of it, your reports included. Without an account there are no cookies.',
      );
    });
  });

  it('says what an account stores while sign-in exists', async () => {
    stubServer({ enabled: [], signIn: true }, null);
    renderAt('/');

    await waitFor(async () =>
      expect(await openNote()).toHaveTextContent(
        'Signing in with GitHub stores your GitHub name, login, avatar and email',
      ),
    );
  });

  it('says what signing in with GitLab stores while it is possible', async () => {
    stubServer({ enabled: [], signIn: true, gitlabSignIn: true }, null);
    renderAt('/');

    await waitFor(async () => {
      const note = await openNote();
      expect(note).toHaveTextContent(
        'Signing in with GitHub or GitLab stores your name, login, avatar and email from there',
      );
      expect(note).toHaveTextContent('the GitHub or GitLab access token and your IP address');
    });
  });

  it('does not mention GitLab while its sign-in is off', async () => {
    stubServer({ enabled: ['accounts'], signIn: true }, null);
    renderAt('/');

    await waitFor(async () => expect(await openNote()).toHaveTextContent('Signing in with GitHub'));
    expect(await openNote()).not.toHaveTextContent('GitLab');
  });
});
