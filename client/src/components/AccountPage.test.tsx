import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { alice, calledUrls, renderAt, stubServer } from '../testRouter.tsx';

const accountsOn = { enabled: ['accounts' as const], signIn: true };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('/account', () => {
  it("shows the signed-in user's profile", async () => {
    stubServer(accountsOn, alice);
    renderAt('/account');

    const page = await screen.findByRole('main');
    await waitFor(() => expect(page).toHaveTextContent('alice@example.com'));
    expect(page).toHaveTextContent('Alice');
    expect(page).toHaveTextContent('@alice');
  });

  // Intended change: deleting the account now asks in a dialog where the user types their login.
  it('deletes the account only after the login is typed in the dialog, then shows the anonymous app', async () => {
    const fetchMock = stubServer(accountsOn, alice);
    renderAt('/account');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete your account?' });
    const confirm = within(dialog).getByRole('button', { name: 'Delete my account' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/type your GitHub login/), 'alic');
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/type your GitHub login/), 'e');
    expect(confirm).toBeEnabled();
    expect(calledUrls(fetchMock).some((url) => url.endsWith('/api/auth/delete-user'))).toBe(false);
    await user.click(confirm);

    await waitFor(() =>
      expect(calledUrls(fetchMock).some((url) => url.endsWith('/api/auth/delete-user'))).toBe(true),
    );
    expect(await screen.findByLabelText('What do you need?')).toBeInTheDocument();
  });

  it('closes the dialog on Cancel without deleting, and asks again from the start', async () => {
    const fetchMock = stubServer(accountsOn, alice);
    renderAt('/account');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Delete account' }));
    await user.type(screen.getByLabelText(/type your GitHub login/), 'alice');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(calledUrls(fetchMock).some((url) => url.endsWith('/api/auth/delete-user'))).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Delete account' }));
    expect(screen.getByLabelText(/type your GitHub login/)).toHaveValue('');
  });

  it('disables the confirm button while the deletion runs, so it is sent once', async () => {
    const fetchMock = stubServer(accountsOn, alice);
    renderAt('/account');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Delete account' }));
    await user.type(screen.getByLabelText(/type your GitHub login/), 'alice');
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const confirm = screen.getByRole('button', { name: 'Delete my account' });
    await user.click(confirm);

    expect(confirm).toBeDisabled();
  });

  it('accepts the login in any case, as GitHub does', async () => {
    stubServer(accountsOn, alice);
    renderAt('/account');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Delete account' }));
    await user.type(screen.getByLabelText(/type your GitHub login/), 'ALICE');

    expect(screen.getByRole('button', { name: 'Delete my account' })).toBeEnabled();
  });

  it('asks to sign in again when the session is too old to delete the account', async () => {
    stubServer(accountsOn, alice, {
      '/api/auth/delete-user': () =>
        Response.json(
          {
            code: 'SESSION_EXPIRED',
            message: 'Session expired. Re-authenticate to perform this action.',
          },
          { status: 400 },
        ),
    });
    renderAt('/account');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Delete account' }));
    await user.type(screen.getByLabelText(/type your GitHub login/), 'alice');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));

    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(
      'For your safety, sign out and sign in again, then delete your account.',
    );
  });

  it("shows the user's avatar and that the account comes from GitHub", async () => {
    stubServer(accountsOn, alice);
    renderAt('/account');

    expect(await screen.findByRole('img', { name: 'Alice' })).toHaveAttribute('src', alice.image);
    expect(screen.getByRole('main')).toHaveTextContent('Signed in with GitHub');
  });

  it('names GitLab, and takes the GitLab login to delete, for a user who only uses GitLab', async () => {
    const fetchMock = stubServer(accountsOn, {
      ...alice,
      login: 'alice-lab',
      providers: ['gitlab'],
    });
    renderAt('/account');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Delete account' }));
    const page = screen.getByRole('main');
    expect(page).toHaveTextContent('Signed in with GitLab. Depsie keeps');
    expect(page).toHaveTextContent('no GitLab token');
    expect(page).toHaveTextContent('Your GitLab account is not affected.');
    expect(page).not.toHaveTextContent('GitHub');
    await user.type(screen.getByLabelText(/type your GitLab login/), 'alice-lab');
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));

    await waitFor(() =>
      expect(calledUrls(fetchMock).some((url) => url.endsWith('/api/auth/delete-user'))).toBe(true),
    );
  });

  it('names both for a user who has used both, and takes the GitHub login to delete', async () => {
    stubServer(accountsOn, { ...alice, providers: ['github', 'gitlab'] });
    renderAt('/account');

    await userEvent.setup().click(await screen.findByRole('button', { name: 'Delete account' }));
    const page = screen.getByRole('main');
    expect(page).toHaveTextContent('Signed in with GitHub or GitLab. Depsie keeps');
    expect(page).toHaveTextContent('no GitHub or GitLab token');
    expect(page).toHaveTextContent('Your GitHub and GitLab accounts are not affected.');
    expect(screen.getByLabelText(/type your GitHub login/)).toBeInTheDocument();
  });

  // Intended change: /account is no longer shown to visitors who are not signed in.
  it('sends a visitor who is not signed in to the sign-in page', async () => {
    stubServer(accountsOn, null);
    const { router } = renderAt('/account');

    expect(await screen.findByRole('heading', { name: 'Sign in to Depsie' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/signin');
  });

  it('sends visitors home while sign-in does not exist', async () => {
    stubServer({ enabled: [], signIn: false }, null);
    const { router } = renderAt('/account');

    expect(await screen.findByLabelText('What do you need?')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(screen.queryByRole('button', { name: 'Delete account' })).not.toBeInTheDocument();
  });
});
