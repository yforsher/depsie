import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ApiKey, FeaturesResponse } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockReport } from '../mockReport';
import { alice, renderAt, stubServer } from '../testRouter.tsx';

const mcpOn: FeaturesResponse = { enabled: ['accounts', 'mcp'], signIn: true };
const mcpOff: FeaturesResponse = { enabled: ['accounts'], signIn: true };
const laptop: ApiKey = { id: 'k1', name: 'laptop', createdAt: '2026-12-01T10:00:00.000Z' };

function answers(keys: ApiKey[]) {
  return {
    '/api/keys': () => Response.json(keys),
    '/api/reports': () => Response.json([]),
    '/api/report': () => Response.json({ report: mockReport, saved: null }),
  };
}

async function result() {
  return screen.findByRole('region', { name: 'Result' });
}

async function getReport() {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('What do you need?'), 'A date picker');
  await user.selectOptions(screen.getByLabelText('Framework'), 'React');
  await user.click(screen.getByRole('button', { name: 'Get recommendation' }));
  await screen.findByRole('heading', { name: /why/i });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('MCP in the app', () => {
  describe('a visitor who is not signed in', () => {
    it('links to the setup guide', async () => {
      stubServer(mcpOn, null, answers([]));
      renderAt('/');

      const column = await result();
      expect(
        await within(column).findByRole('link', { name: 'Depsie MCP server' }),
      ).toHaveAttribute('href', '/mcp');
    });

    it('is invited to sign in before any report', async () => {
      stubServer(mcpOn, null, answers([]));
      renderAt('/');

      const column = await result();
      expect(await within(column).findByText(/Claude Code/)).toBeInTheDocument();
      expect(within(column).getByRole('link', { name: 'Sign in' })).toHaveAttribute(
        'href',
        '/signin',
      );
    });

    it('is invited to sign in under a finished report', async () => {
      stubServer(mcpOn, null, answers([]));
      renderAt('/');
      await getReport();

      const column = await result();
      expect(within(column).getByText(/Claude Code/)).toBeInTheDocument();
      expect(within(column).getByRole('link', { name: 'Sign in' })).toHaveAttribute(
        'href',
        '/signin',
      );
    });

    it('sees what an account gives on the sign-in page, Claude Code included', async () => {
      stubServer(mcpOn, null);
      renderAt('/signin');

      const list = await screen.findByRole('list', { name: 'With an account' });
      expect(within(list).getByText(/Claude Code/)).toBeInTheDocument();
    });

    it('links to the setup guide from the sign-in page', async () => {
      stubServer(mcpOn, null);
      renderAt('/signin');

      const list = await screen.findByRole('list', { name: 'With an account' });
      expect(within(list).getByRole('link', { name: 'Depsie MCP server' })).toHaveAttribute(
        'href',
        '/mcp',
      );
    });
  });

  describe('a signed-in user without a key', () => {
    it('is invited to set up MCP on the home page', async () => {
      stubServer(mcpOn, alice, answers([]));
      renderAt('/');

      const column = await result();
      expect(await within(column).findByRole('link', { name: 'Set up' })).toHaveAttribute(
        'href',
        '/account',
      );
    });

    it('can read the setup guide from the invitation', async () => {
      stubServer(mcpOn, alice, answers([]));
      renderAt('/');

      const column = await result();
      expect(
        await within(column).findByRole('link', { name: 'Depsie MCP server' }),
      ).toHaveAttribute('href', '/mcp');
    });

    it('is invited to set up MCP under a finished report', async () => {
      stubServer(mcpOn, alice, answers([]));
      renderAt('/');
      await getReport();

      const column = await result();
      expect(await within(column).findByRole('link', { name: 'Set up' })).toBeInTheDocument();
    });

    it('is invited to set up MCP on the reports page', async () => {
      stubServer(mcpOn, alice, answers([]));
      renderAt('/reports');

      expect(await screen.findByRole('link', { name: 'Set up' })).toHaveAttribute(
        'href',
        '/account',
      );
    });
  });

  describe('a signed-in user with a key', () => {
    it('sees example requests instead of an invitation on the home page', async () => {
      stubServer(mcpOn, alice, answers([laptop]));
      renderAt('/');

      const column = await result();
      expect(
        await within(column).findByText(/find a date library that fits this project/),
      ).toBeInTheDocument();
      expect(within(column).queryByRole('link', { name: 'Set up' })).not.toBeInTheDocument();
    });

    it('sees no invitation under a report', async () => {
      stubServer(mcpOn, alice, answers([laptop]));
      renderAt('/');
      await within(await result()).findByText(/find a date library/);
      await getReport();
      expect(within(await result()).queryByText(/Claude Code/)).not.toBeInTheDocument();
    });

    it('sees no invitation on the reports page', async () => {
      stubServer(mcpOn, alice, answers([laptop]));
      renderAt('/reports');

      await screen.findByText(/no saved reports yet/);
      expect(screen.queryByRole('link', { name: 'Set up' })).not.toBeInTheDocument();
    });
  });

  describe('while mcp is off', () => {
    it('shows nothing about MCP to a visitor', async () => {
      stubServer(mcpOff, null, answers([]));
      renderAt('/signin');
      await screen.findByRole('button', { name: /sign in with github/i });
      expect(screen.queryByRole('list', { name: 'With an account' })).not.toBeInTheDocument();
      expect(screen.queryByText(/Claude Code/)).not.toBeInTheDocument();
    });

    it('shows nothing about MCP on the home page', async () => {
      stubServer(mcpOff, alice, answers([]));
      renderAt('/');
      await screen.findByRole('button', { name: 'Account menu for Alice' });
      await getReport();
      expect(screen.queryByText(/Claude Code/)).not.toBeInTheDocument();
    });
  });
});
