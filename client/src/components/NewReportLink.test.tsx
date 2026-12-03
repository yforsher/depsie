import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { alice, renderAt, stubServer } from '../testRouter.tsx';

const accountsOn = { enabled: ['accounts' as const], signIn: true };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('New report in the top bar', () => {
  it.each(['/account', '/reports'])('links a signed-in user home from %s', async (path) => {
    stubServer(accountsOn, alice, { '/api/reports': () => Response.json([]) });
    renderAt(path);

    expect(await screen.findByRole('link', { name: 'New report' })).toHaveAttribute('href', '/');
  });

  it('links a visitor home from the sign-in page', async () => {
    stubServer(accountsOn, null);
    renderAt('/signin');

    expect(await screen.findByRole('link', { name: 'New report' })).toHaveAttribute('href', '/');
  });

  it('is not shown on the report form itself', async () => {
    stubServer(accountsOn, alice);
    renderAt('/');

    await screen.findByLabelText('What do you need?');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Account menu/ })).toBeInTheDocument(),
    );
    expect(screen.queryByRole('link', { name: 'New report' })).not.toBeInTheDocument();
  });
});
