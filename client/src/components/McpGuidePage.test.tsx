import { screen, waitFor, within } from '@testing-library/react';
import type { FeaturesResponse } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { alice, renderAt, stubServer } from '../testRouter.tsx';

const mcpOn: FeaturesResponse = { enabled: ['accounts', 'mcp'], signIn: true };
const mcpOff: FeaturesResponse = { enabled: ['accounts'], signIn: true };
const sections = [
  'Get a key',
  'Claude Code',
  'Codex',
  'Cursor',
  'Other agents',
  'What your agent can do',
  'What is sent',
  'Revoke a key',
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('/mcp', () => {
  it('shows a visitor every section of the guide, with this site as the server', async () => {
    stubServer(mcpOn, null);
    renderAt('/mcp');

    expect(
      await screen.findByRole('heading', { name: 'Use Depsie from your AI agent (MCP)' }),
    ).toBeInTheDocument();
    for (const name of sections) {
      expect(screen.getByRole('heading', { name, level: 2 })).toBeInTheDocument();
    }
    expect(screen.getByRole('main')).toHaveTextContent(
      `claude mcp add --transport http --scope user depsie ${window.location.origin}/api/mcp`,
    );
  });

  it('shows the Codex CLI command and keeps manual setup collapsed', async () => {
    stubServer(mcpOn, null);
    renderAt('/mcp');

    const codex = (await screen.findByRole('heading', { name: 'Codex' })).closest('section')!;
    expect(codex).toHaveTextContent(
      `codex mcp add depsie --url ${window.location.origin}/api/mcp --bearer-token-env-var DEPSIE_API_KEY`,
    );
    expect(codex).toHaveTextContent('export DEPSIE_API_KEY=');
    expect(codex).toHaveTextContent('$env:DEPSIE_API_KEY =');
    const manual = within(codex)
      .getByText(/\[mcp_servers\.depsie\]/)
      .closest('details');
    expect(manual).not.toHaveAttribute('open');
  });

  it('asks a visitor to sign in to get a key', async () => {
    stubServer(mcpOn, null);
    renderAt('/mcp');

    const getKey = (await screen.findByRole('heading', { name: 'Get a key' })).closest('section')!;
    expect(within(getKey).getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/signin',
    );
  });

  it.each([
    ['names GitHub while gitlab is off', mcpOn, 'Sign in to Depsie with GitHub and open Account'],
    [
      'names no provider while gitlab is on',
      { ...mcpOn, enabled: [...mcpOn.enabled, 'gitlab' as const] },
      'Sign in to Depsie and open Account',
    ],
  ])('%s', async (_case, features, text) => {
    stubServer(features, null);
    renderAt('/mcp');

    const getKey = (await screen.findByRole('heading', { name: 'Get a key' })).closest('section')!;
    expect(getKey).toHaveTextContent(text);
  });

  it('sends a signed-in user to the account page to get a key', async () => {
    stubServer(mcpOn, alice, { '/api/keys': () => Response.json([]) });
    renderAt('/mcp');

    const getKey = (await screen.findByRole('heading', { name: 'Get a key' })).closest('section')!;
    expect(within(getKey).getByRole('link', { name: 'Account' })).toHaveAttribute(
      'href',
      '/account',
    );
    expect(within(getKey).queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
  });

  it('sends visitors home while mcp is off', async () => {
    stubServer(mcpOff, null);
    const { router } = renderAt('/mcp');

    expect(await screen.findByLabelText('What do you need?')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});
