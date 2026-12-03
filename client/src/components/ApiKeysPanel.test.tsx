import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ApiKey } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { alice, calledUrls, renderAt, stubServer } from '../testRouter.tsx';

const mcpOn = { enabled: ['accounts' as const, 'mcp' as const], signIn: true };
const laptop: ApiKey = { id: 'k1', name: 'laptop', createdAt: '2026-12-01T10:00:00.000Z' };

// The key routes as the server answers them, over a list kept here.
function keyServer(keys: ApiKey[]) {
  return {
    '/api/keys': (init?: RequestInit) => {
      if (init?.method !== 'POST') return Response.json(keys);
      const { name } = JSON.parse(String(init.body)) as { name: string };
      const created = { id: 'k2', name, createdAt: '2026-12-02T10:00:00.000Z' };
      keys.push(created);
      return Response.json({ ...created, key: 'depsie_secret' }, { status: 201 });
    },
    '/api/keys/k1': () => {
      keys.splice(0, 1);
      return new Response(null, { status: 204 });
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('API keys panel', () => {
  it('is not shown while mcp is off', async () => {
    stubServer({ enabled: ['accounts'], signIn: true }, alice);
    renderAt('/account');

    await screen.findByText('alice@example.com');
    expect(screen.queryByRole('region', { name: 'API keys' })).not.toBeInTheDocument();
  });

  // Intended change: the setup guide is a page in the app, no longer docs/mcp.md on GitHub.
  it('lists the keys with a link to the setup guide', async () => {
    stubServer(mcpOn, alice, keyServer([laptop]));
    renderAt('/account');

    const panel = await screen.findByRole('region', { name: 'API keys' });
    expect(await within(panel).findByText('laptop')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: /setup guide/i })).toHaveAttribute(
      'href',
      '/mcp',
    );
  });

  it('shows a new key once, with a copy button and a note that it is not shown again', async () => {
    stubServer(mcpOn, alice, keyServer([]));
    renderAt('/account');
    // userEvent provides navigator.clipboard, so it is set up first.
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const panel = await screen.findByRole('region', { name: 'API keys' });

    await user.type(within(panel).getByLabelText('Key name'), 'desktop');
    await user.click(within(panel).getByRole('button', { name: 'Create key' }));

    expect(await within(panel).findByDisplayValue('depsie_secret')).toBeInTheDocument();
    expect(panel).toHaveTextContent('It will not be shown again.');
    await user.click(within(panel).getByRole('button', { name: 'Copy key' }));
    expect(writeText).toHaveBeenCalledWith('depsie_secret');
    expect(await within(panel).findByText('desktop')).toBeInTheDocument();
  });

  it('gives the numbered setup steps while the user has no key', async () => {
    stubServer(mcpOn, alice, keyServer([]));
    renderAt('/account');

    const panel = await screen.findByRole('region', { name: 'API keys' });
    const steps = await within(panel).findByRole('list', { name: 'Setup steps' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(3);
  });

  it('copies the ready command for Claude Code after a key is created', async () => {
    stubServer(mcpOn, alice, keyServer([]));
    renderAt('/account');
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const panel = await screen.findByRole('region', { name: 'API keys' });

    await user.type(within(panel).getByLabelText('Key name'), 'desktop');
    await user.click(within(panel).getByRole('button', { name: 'Create key' }));
    await user.click(await within(panel).findByRole('button', { name: 'Copy command' }));

    expect(writeText).toHaveBeenCalledWith(
      `claude mcp add --transport http --scope user depsie ${window.location.origin}/api/mcp --header "Authorization: Bearer depsie_secret"`,
    );
  });

  it('gives the server address and header for other agents after a key is created', async () => {
    stubServer(mcpOn, alice, keyServer([]));
    renderAt('/account');
    const user = userEvent.setup();
    const panel = await screen.findByRole('region', { name: 'API keys' });

    await user.type(within(panel).getByLabelText('Key name'), 'desktop');
    await user.click(within(panel).getByRole('button', { name: 'Create key' }));

    expect(await within(panel).findByText(/Codex, Cursor/)).toBeInTheDocument();
    expect(within(panel).getByText(`${window.location.origin}/api/mcp`)).toBeInTheDocument();
    expect(within(panel).getByText('Authorization: Bearer depsie_secret')).toBeInTheDocument();
  });

  it('shows the command for another computer and example requests once there is a key', async () => {
    stubServer(mcpOn, alice, keyServer([laptop]));
    renderAt('/account');

    const panel = await screen.findByRole('region', { name: 'API keys' });
    expect(
      await within(panel).findByText(/^claude mcp add .*Bearer <your key>"$/),
    ).toBeInTheDocument();
    expect(within(panel).getByText('Authorization: Bearer <your key>')).toBeInTheDocument();
    expect(
      within(panel).getByText(/find a date library that fits this project/),
    ).toBeInTheDocument();
    expect(within(panel).queryByRole('list', { name: 'Setup steps' })).not.toBeInTheDocument();
  });

  it('revokes a key after a confirmation', async () => {
    const fetchMock = stubServer(mcpOn, alice, keyServer([laptop]));
    renderAt('/account');
    const user = userEvent.setup();
    const panel = await screen.findByRole('region', { name: 'API keys' });

    await user.click(await within(panel).findByRole('button', { name: 'Revoke' }));
    expect(calledUrls(fetchMock).some((url) => url.endsWith('/api/keys/k1'))).toBe(false);
    await user.click(within(panel).getByRole('button', { name: 'Revoke permanently' }));

    await waitFor(() => expect(within(panel).queryByText('laptop')).not.toBeInTheDocument());
  });
});
