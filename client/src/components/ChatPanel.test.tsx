import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChatMessage, OwnedReport } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockReport } from '../mockReport';
import { alice, renderAt, stubServer } from '../testRouter';

const id = '00000000-0000-4000-8000-000000000001';
const owned: OwnedReport = {
  id,
  report: mockReport,
  expiresAt: '2027-02-25T10:00:00.000Z',
  shareId: null,
  owned: true,
  olderFormat: false,
  version: 2,
  versions: [
    { version: 1, source: 'pipeline', createdAt: mockReport.generatedAt },
    { version: 2, source: 'refresh', createdAt: mockReport.generatedAt },
  ],
};
const chatOn = {
  enabled: ['accounts' as const, 'chat' as const],
  signIn: true,
};
const evidence = (fetchedAt: string) => [
  {
    package: 'zod',
    field: 'vulnerabilities.known',
    source: 'OSV',
    url: 'https://osv.dev/list?ecosystem=npm&q=zod',
    fetchedAt,
  },
];
const stored: ChatMessage[] = [
  {
    role: 'user',
    text: 'Which one has the most downloads?',
    evidence: null,
    answered: null,
    createdAt: '2026-10-22T10:00:00Z',
  },
  {
    role: 'assistant',
    text: 'zod has 6.1 million weekly downloads.',
    evidence: evidence('2026-10-22T09:00:00Z'),
    answered: true,
    createdAt: '2026-10-22T10:00:01Z',
  },
];

function stream(...events: [string, unknown][]) {
  const body = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  return new Response(body.join(''), { headers: { 'Content-Type': 'text/event-stream' } });
}

function reply(fields: Partial<ChatMessage>): ChatMessage {
  return {
    role: 'assistant',
    text: 'OSV lists no known vulnerabilities for zod.',
    evidence: evidence('2026-12-03T10:00:00Z'),
    answered: true,
    createdAt: '2026-12-03T10:00:01Z',
    ...fields,
  };
}

function serve(answers: Record<string, (init?: RequestInit) => Response> = {}, flags = chatOn) {
  return stubServer(flags, alice, {
    [`/api/reports/${id}`]: () => Response.json(owned),
    [`/api/reports/${id}?version=1`]: () => Response.json({ ...owned, version: 1 }),
    [`/api/reports/${id}/chat`]: (init) =>
      init?.method === 'POST' ? answers.post!(init) : Response.json(stored),
    ...answers,
  });
}

async function ask(question: string) {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('Your question'), question);
  await user.click(screen.getByRole('button', { name: 'Ask' }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('chat panel', () => {
  it('shows the stored conversation and the privacy note on the latest version', async () => {
    serve();
    renderAt(`/reports/${id}`);

    const panel = await screen.findByRole('region', { name: 'Chat about this report' });
    expect(await within(panel).findByText('Which one has the most downloads?')).toBeInTheDocument();
    expect(within(panel).getByText(/zod has 6.1 million weekly downloads/)).toBeInTheDocument();
    expect(
      within(panel).getByText(/Do not paste a package.json or anything private/),
    ).toBeInTheDocument();
  });

  it('is hidden while chat is off', async () => {
    serve({}, { enabled: ['accounts'], signIn: true });
    renderAt(`/reports/${id}`);

    await screen.findByRole('heading', { name: 'Recommendation' });
    expect(
      screen.queryByRole('region', { name: 'Chat about this report' }),
    ).not.toBeInTheDocument();
  });

  it('is hidden on an earlier version', async () => {
    serve();
    renderAt(`/reports/${id}?version=1`);

    await screen.findByText(/You are viewing version 1/);
    expect(
      screen.queryByRole('region', { name: 'Chat about this report' }),
    ).not.toBeInTheDocument();
  });

  it('is hidden on a shared report', async () => {
    serve({
      '/api/s/abc': () =>
        Response.json({
          report: mockReport,
          expiresAt: owned.expiresAt,
          deletable: false,
          olderFormat: false,
        }),
    });
    renderAt('/s/abc');

    await screen.findByRole('heading', { name: 'Recommendation' });
    expect(
      screen.queryByRole('region', { name: 'Chat about this report' }),
    ).not.toBeInTheDocument();
  });

  it('shows the steps, then the reply with its sources', async () => {
    serve({
      post: () =>
        stream(
          ['step', { tool: 'getReport' }],
          ['step', { tool: 'checkVulnerabilities' }],
          ['reply', reply({ evidence: evidence('2026-10-22T09:30:00Z') })],
        ),
    });
    renderAt(`/reports/${id}`);

    await ask('Does zod have vulnerabilities?');

    const panel = screen.getByRole('region', { name: 'Chat about this report' });
    expect(
      await within(panel).findByText(/OSV lists no known vulnerabilities/),
    ).toBeInTheDocument();
    expect(within(panel).getByText('Does zod have vulnerabilities?')).toBeInTheDocument();
    // One for the stored reply, one for the new one.
    expect(within(panel).getAllByRole('link', { name: 'OSV' })).toHaveLength(2);
    // Same day as the report's data: no note about newer data.
    expect(within(panel).queryByText(/Refresh the report to update it/)).not.toBeInTheDocument();
  });

  it('lists each step while the turn runs', async () => {
    let finish: () => void = () => {};
    const body = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(
          encoder.encode('event: step\ndata: {"tool":"checkVulnerabilities"}\n\n'),
        );
        finish = () => {
          controller.enqueue(
            encoder.encode(`event: reply\ndata: ${JSON.stringify(reply({}))}\n\n`),
          );
          controller.close();
        };
      },
    });
    serve({ post: () => new Response(body) });
    renderAt(`/reports/${id}`);

    await ask('Does zod have vulnerabilities?');

    expect(await screen.findByText('Checking known vulnerabilities')).toBeInTheDocument();
    finish();
    expect(await screen.findByText(/OSV lists no known vulnerabilities/)).toBeInTheDocument();
    expect(screen.queryByText('Checking known vulnerabilities')).not.toBeInTheDocument();
  });

  it('says when a reply uses newer data than the report', async () => {
    serve({ post: () => stream(['reply', reply({})]) });
    renderAt(`/reports/${id}`);

    await ask('Does zod have vulnerabilities?');

    expect(
      await screen.findByText(
        'Based on data fetched on Dec 3, 2026; the report shows data from Oct 22, 2026. Refresh the report to update it.',
      ),
    ).toBeInTheDocument();
  });

  it('marks a reply the data does not answer', async () => {
    serve({
      post: () =>
        stream([
          'reply',
          reply({
            text: 'The data does not say which one the team prefers.',
            evidence: [],
            answered: false,
          }),
        ]),
    });
    renderAt(`/reports/${id}`);

    await ask('Which one does my team prefer?');

    expect(await screen.findByText('Not answered by the data')).toBeInTheDocument();
    // No empty source list after a reply that cites nothing.
    expect(
      screen.getByText(/The data does not say which one the team prefers/).closest('p'),
    ).toHaveTextContent(/^The data does not say which one the team prefers\.$/);
  });

  it('does not show a refused question in the conversation', async () => {
    serve({ post: () => Response.json({ error: 'Limit reached.' }, { status: 429 }) });
    renderAt(`/reports/${id}`);

    await ask('A refused question');

    await screen.findByRole('alert');
    expect(screen.queryByText('A refused question', { selector: 'li p' })).not.toBeInTheDocument();
  });

  it('shows the limit message for 429 and the reason of a failed turn', async () => {
    const limit = 'The daily limit of 30 chat turns was reached; it resets at midnight UTC.';
    serve({ post: () => Response.json({ error: limit }, { status: 429 }) });
    renderAt(`/reports/${id}`);

    await ask('Does zod have vulnerabilities?');
    expect(await screen.findByRole('alert')).toHaveTextContent(limit);

    serve({
      post: () =>
        stream(['error', { error: 'The AI step failed: Reply cites data that was not fetched' }]),
    });
    await ask(' again');
    expect(await screen.findByRole('alert')).toHaveTextContent('The AI step failed');
  });
});
