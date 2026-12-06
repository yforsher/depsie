import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { OwnedReport, ReportSummary, WatchFinding, WatchState } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockReport } from '../mockReport';
import { alice, calledUrls, renderAt, stubServer } from '../testRouter';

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
const watchOn = { enabled: ['accounts' as const, 'watch' as const], signIn: true };
const watchOff = { enabled: ['accounts' as const], signIn: true };

const finding = (fields: Partial<WatchFinding>): WatchFinding => ({
  id: 1,
  package: 'zod',
  version: '3.23.8',
  kind: 'vulnerability',
  key: 'GHSA-new',
  facts: {
    source: 'OSV',
    page: 'https://osv.dev/list?ecosystem=npm&q=zod',
    fetchedAt: '2026-12-06T04:00:00.000Z',
    severity: 'HIGH',
  },
  alreadyThere: false,
  status: 'open',
  createdAt: '2026-12-06T04:00:00.000Z',
  ...fields,
});

const state: WatchState = {
  enabled: true,
  findings: [
    finding({}),
    finding({
      id: 2,
      key: 'MAL-1',
      facts: { ...finding({}).facts, severity: null },
      alreadyThere: true,
    }),
  ],
  proposal: {
    report: { ...mockReport, need: 'validate forms, as watched' },
    createdAt: '2026-12-06T04:05:00.000Z',
  },
};

function serve(
  answers: Record<string, (init?: RequestInit) => Response> = {},
  flags: typeof watchOn | typeof watchOff = watchOn,
) {
  return stubServer(flags, alice, {
    [`/api/reports/${id}`]: () => Response.json(owned),
    [`/api/reports/${id}?version=1`]: () => Response.json({ ...owned, version: 1 }),
    [`/api/reports/${id}/watch`]: () => Response.json(state),
    ...answers,
  });
}

const panel = () => screen.findByRole('region', { name: 'Watch' });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('watch panel', () => {
  // The panel names each package version once, over its findings, with the source and date once.
  it('groups the findings by package version, with their source and fetch date', async () => {
    serve();
    renderAt(`/reports/${id}`);

    const watch = await panel();
    const group = await within(watch).findByRole('region', { name: 'zod 3.23.8' });
    expect(within(group).getByRole('heading', { name: 'zod 3.23.8' })).toBeInTheDocument();
    expect(within(watch).getAllByText(/zod 3\.23\.8/)).toHaveLength(1);
    expect(within(group).getByText('2 vulnerabilities')).toBeInTheDocument();
    expect(within(group).getByText('OSV, fetched Dec 6, 2026.')).toBeInTheDocument();
    // Collapsible, and open to start with.
    expect(within(group).getByRole('group')).toHaveAttribute('open');
  });

  // The advisory page shows the id and its aliases, so the card only links to it.
  it('links each finding to its own OSV advisory, with the id in its tooltip', async () => {
    serve();
    renderAt(`/reports/${id}`);

    const watch = await panel();
    const link = await within(watch).findByRole('link', { name: 'GHSA-new on OSV' });
    expect(link).toHaveAttribute('href', 'https://osv.dev/vulnerability/GHSA-new');
    expect(link).toHaveAttribute('title', 'GHSA-new');
    expect(link).toHaveTextContent('OSV advisory');
    expect(within(watch).queryByText('GHSA-new')).not.toBeInTheDocument();
    expect(within(watch).queryByRole('button', { name: 'Copy id' })).not.toBeInTheDocument();
  });

  it('shows Critical in sentence case, marked stronger than High', async () => {
    const critical = finding({ facts: { ...finding({}).facts, severity: 'CRITICAL' } });
    const high = finding({ id: 2, key: 'GHSA-high' });
    serve({
      [`/api/reports/${id}/watch`]: () => Response.json({ ...state, findings: [critical, high] }),
    });
    renderAt(`/reports/${id}`);

    const watch = await panel();
    const card = (name: string) => within(watch).getByRole('link', { name }).closest('li')!;
    await within(watch).findByRole('link', { name: 'GHSA-new on OSV' });
    expect(within(card('GHSA-new on OSV')).getByText('Critical')).toHaveClass('chip-critical');
    expect(within(card('GHSA-high on OSV')).getByText('High')).toHaveClass('chip-danger');
  });

  it("quotes npm's deprecation message, since the package's author writes it", async () => {
    const deprecated = finding({
      kind: 'deprecation',
      key: 'deprecated',
      facts: {
        source: 'npm',
        page: 'https://www.npmjs.com/package/zod/v/3.23.8',
        fetchedAt: '2026-12-06T04:00:00.000Z',
        deprecated: 'Use zod 4',
      },
    });
    serve({
      [`/api/reports/${id}/watch`]: () => Response.json({ ...state, findings: [deprecated] }),
    });
    renderAt(`/reports/${id}`);

    const watch = await panel();
    expect(await within(watch).findByText('"Use zod 4"')).toBeInTheDocument();
    expect(within(watch).getByText('Deprecated')).toBeInTheDocument();
    expect(within(watch).getByRole('link', { name: 'npm page' })).toHaveAttribute(
      'href',
      'https://www.npmjs.com/package/zod/v/3.23.8',
    );
  });

  it("shows OSV's severity, its summary unquoted and whether the latest version has it", async () => {
    const summarized = finding({
      facts: {
        ...finding({}).facts,
        summary: 'Server-side request forgery in zod',
        latest: { version: '3.24.0', stillHas: false },
      },
    });
    const bare = finding({ id: 2, key: 'GHSA-bare' });
    serve({
      [`/api/reports/${id}/watch`]: () => Response.json({ ...state, findings: [summarized, bare] }),
    });
    renderAt(`/reports/${id}`);

    const watch = await panel();
    const card = (link: string) => within(watch).getByRole('link', { name: link }).closest('li')!;
    await within(watch).findByRole('link', { name: 'GHSA-new on OSV' });
    const row = card('GHSA-new on OSV');
    expect(within(row).getByText('High')).toBeInTheDocument();
    expect(within(row).getByText('Server-side request forgery in zod')).toBeInTheDocument();
    expect(within(row).getByText('Fixed in 3.24.0')).toBeInTheDocument();
    const bareRow = card('GHSA-bare on OSV');
    expect(within(bareRow).getByText('High')).toBeInTheDocument();
    expect(within(bareRow).getByText('No summary given in OSV')).toBeInTheDocument();
    expect(within(bareRow).queryByText(/"/)).not.toBeInTheDocument();
  });

  it('says when OSV gives no severity, and when one finding was already there', async () => {
    serve();
    renderAt(`/reports/${id}`);

    const watch = await panel();
    const row = (await within(watch).findByRole('link', { name: 'MAL-1 on OSV' })).closest('li')!;
    expect(within(row).getByText('No severity given in OSV')).toBeInTheDocument();
    expect(within(row).queryByText('High')).not.toBeInTheDocument();
    expect(within(row).getByText(/already there when the watch started/i)).toBeInTheDocument();
    const other = within(watch).getByRole('link', { name: 'GHSA-new on OSV' }).closest('li')!;
    expect(
      within(other).queryByText(/already there when the watch started/i),
    ).not.toBeInTheDocument();
  });

  // The group's leading line, written by code from the findings' facts, never by the model.
  describe('what the latest version fixes', () => {
    type Latest = { version: string; stillHas: boolean; added?: number };
    const advisory = (n: number, latest: Latest, fields: Partial<WatchFinding> = {}) =>
      finding({ id: n, key: `GHSA-${n}`, facts: { ...finding({}).facts, latest }, ...fields });
    const show = async (findings: WatchFinding[], proposal = state.proposal) => {
      serve({
        [`/api/reports/${id}/watch`]: () => Response.json({ ...state, findings, proposal }),
      });
      renderAt(`/reports/${id}`);
      return within(await panel()).findByRole('region', { name: 'zod 3.23.8' });
    };
    const line = (group: HTMLElement) => within(group).getByRole('note');

    it('tells the owner to update when the latest version fixes all and adds none, across a major version', async () => {
      const fixed = { version: '4.1.0', stillHas: false, added: 0 };
      const group = await show([advisory(1, fixed), advisory(2, fixed)], null);

      expect(line(group)).toHaveTextContent(
        'Update to zod 4.1.0: it fixes all 2 vulnerabilities and adds no high or critical one. This is a major version change from 3.23.8.',
      );
      expect(line(group)).toHaveClass('watch-verdict-clean');
      // Said once, so no card repeats it.
      expect(within(group).queryByText(/Fixed in|Still in/)).not.toBeInTheDocument();
    });

    it('says nothing of a major version change within the same major version', async () => {
      const group = await show(
        [advisory(1, { version: '3.24.0', stillHas: false, added: 0 })],
        null,
      );

      expect(line(group)).toHaveTextContent(
        'Update to zod 3.24.0: it fixes this vulnerability and adds no high or critical one.',
      );
      expect(line(group)).not.toHaveTextContent('major');
    });

    it('says how many high or critical vulnerabilities the latest version adds, and is not clean', async () => {
      const fixed = { version: '4.1.0', stillHas: false, added: 2 };
      const group = await show([advisory(1, fixed), advisory(2, fixed)], null);

      expect(line(group)).toHaveTextContent(
        'Update to zod 4.1.0: it fixes all 2 vulnerabilities, but has 2 new high or critical ones.',
      );
      expect(line(group)).toHaveClass('watch-verdict-mixed');
    });

    it('says how many it fixes when some are still there, and marks each card', async () => {
      const group = await show(
        [
          advisory(1, { version: '3.24.0', stillHas: true, added: 0 }),
          advisory(2, { version: '3.24.0', stillHas: false, added: 0 }),
          advisory(3, { version: '3.24.0', stillHas: false, added: 0 }),
        ],
        null,
      );

      expect(line(group)).toHaveTextContent(
        'Update to zod 3.24.0: it fixes 2 of these 3 vulnerabilities and adds no high or critical one. 1 is still there, marked below.',
      );
      expect(line(group)).toHaveClass('watch-verdict-mixed');
      expect(within(group).getAllByText('Still in 3.24.0')).toHaveLength(1);
      expect(within(group).getAllByText('Fixed in 3.24.0')).toHaveLength(2);
    });

    it('says the latest version still has them all, without telling the owner to update', async () => {
      const still = { version: '3.24.0', stillHas: true, added: 0 };
      const group = await show([advisory(1, still), advisory(2, still), advisory(3, still)], null);

      expect(line(group)).toHaveTextContent('zod 3.24.0, the latest version, still has all 3.');
      expect(line(group)).not.toHaveTextContent('Update to');
      expect(line(group)).toHaveClass('watch-verdict-none');
      expect(within(group).queryByText(/Still in/)).not.toBeInTheDocument();
    });

    it('leaves the added count out for findings raised before it was kept', async () => {
      const fixed = { version: '4.1.0', stillHas: false };
      const group = await show([advisory(1, fixed), advisory(2, fixed)], null);

      expect(line(group)).toHaveTextContent('Update to zod 4.1.0: it fixes all 2 vulnerabilities.');
      expect(line(group)).not.toHaveTextContent('adds');
      expect(line(group)).not.toHaveClass('watch-verdict-clean');
      // Not a warning either: only the added count is unknown, so the line states plain facts.
      expect(line(group)).toHaveClass('watch-verdict-plain');
      expect(line(group).querySelector('svg')).toBeNull();
    });

    it('states a deprecation on its own, not counted with the vulnerabilities', async () => {
      const deprecated = finding({
        id: 9,
        kind: 'deprecation',
        key: 'deprecation',
        facts: {
          source: 'npm',
          page: 'https://www.npmjs.com/package/zod/v/3.23.8',
          fetchedAt: '2026-12-06T04:00:00.000Z',
          deprecated: 'Use zod 4',
          latest: { version: '4.1.0', stillHas: false },
        },
      });
      const group = await show(
        [advisory(1, { version: '4.1.0', stillHas: false, added: 0 }), deprecated],
        null,
      );

      expect(line(group)).toHaveTextContent(
        'Update to zod 4.1.0: it fixes this vulnerability and adds no high or critical one. 4.1.0 is not deprecated.',
      );
    });

    it('says what the pending proposal ranks for the package', async () => {
      const fixed = { version: '4.1.0', stillHas: false, added: 0 };
      const ranks = { version: '4.1.0', stillHas: false };
      const group = await show([
        advisory(1, fixed, { proposal: ranks }),
        advisory(2, fixed, { proposal: ranks }),
      ]);

      expect(
        within(group).getByText('The proposed version ranks zod 4.1.0, which has none of these.'),
      ).toBeInTheDocument();
    });

    it('says when the pending proposal no longer ranks the package', async () => {
      const group = await show([
        advisory(
          1,
          { version: '4.1.0', stillHas: false, added: 0 },
          {
            proposal: { version: null, stillHas: false },
          },
        ),
      ]);

      expect(
        within(group).getByText('The proposed version does not rank zod.'),
      ).toBeInTheDocument();
    });

    it('marks the cards the proposal still has when only some are', async () => {
      const latest = { version: '3.24.0', stillHas: true, added: 0 };
      const group = await show([
        advisory(1, latest, { proposal: { version: '3.24.0', stillHas: true } }),
        advisory(2, latest, { proposal: { version: '3.24.0', stillHas: false } }),
      ]);

      expect(
        within(group).getByText(
          'The proposed version ranks zod 3.24.0, which still has 1 of these 2.',
        ),
      ).toBeInTheDocument();
      expect(within(group).getAllByText('Still in the proposal')).toHaveLength(1);
      expect(within(group).getAllByText('Not in the proposal')).toHaveLength(1);
    });
  });

  it('says once, over the group, when all its findings were already there', async () => {
    const before = (fields: Partial<WatchFinding>) => finding({ alreadyThere: true, ...fields });
    serve({
      [`/api/reports/${id}/watch`]: () =>
        Response.json({ ...state, findings: [before({}), before({ id: 2, key: 'GHSA-two' })] }),
    });
    renderAt(`/reports/${id}`);

    const watch = await panel();
    expect(await within(watch).findAllByText(/already there when the watch started/i)).toHaveLength(
      1,
    );
  });

  it('shows the proposed version, then approves it and shows the new version', async () => {
    const approved = { ...owned, version: 3, report: state.proposal!.report };
    const server = serve({
      [`/api/reports/${id}/watch/approve`]: () => Response.json(approved),
    });
    renderAt(`/reports/${id}`);

    const watch = await panel();
    expect(await within(watch).findByText(/validate forms, as watched/)).toBeInTheDocument();
    await userEvent.setup().click(within(watch).getByRole('button', { name: 'Approve' }));

    expect(calledUrls(server)).toContain(`/api/reports/${id}/watch/approve`);
    const approveCall = server.mock.calls.find(([url]) => String(url).endsWith('/approve'));
    expect(approveCall![1]).toMatchObject({ method: 'POST' });
    expect(calledUrls(server).filter((url) => url === `/api/reports/${id}`).length).toBeGreaterThan(
      1,
    );
  });

  // A refresh drops the pending proposal on the server, so the panel reads the watch again.
  it('shows no proposal after a refresh', async () => {
    let refreshed = false;
    serve({
      [`/api/reports/${id}/watch`]: () =>
        Response.json(refreshed ? { ...state, findings: [], proposal: null } : state),
      [`/api/reports/${id}/refresh`]: () => {
        refreshed = true;
        return Response.json({
          ...owned,
          version: 3,
          versions: [
            ...owned.versions,
            { version: 3, source: 'refresh', createdAt: mockReport.generatedAt },
          ],
        });
      },
    });
    renderAt(`/reports/${id}`);
    const watch = await panel();
    await within(watch).findByRole('button', { name: 'Approve' });

    // The report's own warning; the proposed version has one too.
    const [warning] = await screen.findAllByRole('note', { name: 'Old data' });
    await userEvent.setup().click(within(warning!).getByRole('button', { name: 'Refresh' }));

    // The panel stays, as the new version is the latest, but its proposal is gone.
    await screen.findByRole('link', { name: /Version 3, refresh/ });
    await waitFor(() =>
      expect(within(watch).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument(),
    );
    expect(within(watch).getByRole('heading', { name: 'Watch' })).toBeInTheDocument();
  });

  it('dismisses the proposal', async () => {
    const server = serve({
      [`/api/reports/${id}/watch/dismiss`]: () => new Response(null, { status: 204 }),
    });
    renderAt(`/reports/${id}`);

    const watch = await panel();
    await userEvent.setup().click(await within(watch).findByRole('button', { name: 'Dismiss' }));

    const dismissCall = server.mock.calls.find(([url]) => String(url).endsWith('/dismiss'));
    expect(dismissCall![1]).toMatchObject({ method: 'POST' });
    const watchReads = calledUrls(server).filter((url) => url === `/api/reports/${id}/watch`);
    expect(watchReads.length).toBeGreaterThan(1);
  });

  it('turns the watch on and off with its switch', async () => {
    const server = serve({
      [`/api/reports/${id}/watch`]: (init) =>
        init?.method === 'PUT'
          ? new Response(null, { status: 204 })
          : Response.json({ ...state, enabled: false }),
    });
    renderAt(`/reports/${id}`);

    const watch = await panel();
    const toggle = await within(watch).findByRole('checkbox', { name: /Watch this report/ });
    expect(toggle).not.toBeChecked();
    await userEvent.setup().click(toggle);

    const put = server.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(put![0]).toBe(`/api/reports/${id}/watch`);
    expect(JSON.parse(String(put![1]!.body))).toEqual({ enabled: true });
  });

  it('is hidden while watch is off', async () => {
    const server = serve({}, watchOff);
    renderAt(`/reports/${id}`);

    await screen.findByRole('heading', { name: 'Recommendation' });
    expect(screen.queryByRole('region', { name: 'Watch' })).not.toBeInTheDocument();
    expect(calledUrls(server)).not.toContain(`/api/reports/${id}/watch`);
  });

  it('is hidden on an earlier version', async () => {
    serve();
    renderAt(`/reports/${id}?version=1`);

    await screen.findByText(/You are viewing version 1/);
    expect(screen.queryByRole('region', { name: 'Watch' })).not.toBeInTheDocument();
  });

  it('is hidden on a shared report', async () => {
    const server = serve({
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
    expect(screen.queryByRole('region', { name: 'Watch' })).not.toBeInTheDocument();
    expect(calledUrls(server).some((url) => url.includes('/watch'))).toBe(false);
  });

  it('labels a version from the watch', async () => {
    serve({
      [`/api/reports/${id}`]: () =>
        Response.json({
          ...owned,
          versions: [...owned.versions, { version: 3, source: 'watch', createdAt: '2026-12-06' }],
          version: 3,
        }),
    });
    renderAt(`/reports/${id}`);

    expect(await screen.findByText(/Version 3, watch/)).toBeInTheDocument();
  });
});

describe('watch on the reports list', () => {
  const summary = (fields: Partial<ReportSummary>): ReportSummary => ({
    id,
    need: 'validate forms',
    framework: 'React',
    updatedAt: '2026-12-06T04:00:00.000Z',
    versionCount: 1,
    shared: false,
    ...fields,
  });

  it('has a switch per report and marks a pending proposal', async () => {
    const other = '00000000-0000-4000-8000-000000000002';
    const server = stubServer(watchOn, alice, {
      '/api/reports': () =>
        Response.json([
          summary({ watched: true, proposal: true }),
          summary({ id: other, need: 'parse dates', watched: false, proposal: false }),
        ]),
      [`/api/reports/${other}/watch`]: () => new Response(null, { status: 204 }),
    });
    renderAt('/reports');

    const cards = await screen.findAllByRole('listitem');
    expect(within(cards[0]!).getByText('Proposal')).toBeInTheDocument();
    expect(within(cards[1]!).queryByText('Proposal')).not.toBeInTheDocument();
    expect(within(cards[0]!).getByRole('checkbox', { name: /Watch/ })).toBeChecked();
    await userEvent.setup().click(within(cards[1]!).getByRole('checkbox', { name: /Watch/ }));

    const put = server.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(put![0]).toBe(`/api/reports/${other}/watch`);
    expect(JSON.parse(String(put![1]!.body))).toEqual({ enabled: true });
  });

  it('shows no switch while watch is off', async () => {
    stubServer(watchOff, alice, { '/api/reports': () => Response.json([summary({})]) });
    renderAt('/reports');

    await screen.findByText('validate forms');
    expect(screen.queryByRole('checkbox', { name: /Watch/ })).not.toBeInTheDocument();
  });
});

describe('privacy note', () => {
  it('describes the watch while it is on', async () => {
    stubServer(watchOn, alice, {});
    renderAt('/');

    await userEvent
      .setup()
      .click(await screen.findByRole('button', { name: 'How your data is handled' }));

    expect(
      await screen.findByText(/The watch keeps, for each report you watch/),
    ).toBeInTheDocument();
  });
});

// The proposal's ranking against the latest version's, worked out in code: the latest ranks
// react-day-picker 9.11.1 first and react-datepicker 8.8.0 second (mockReport).
describe('ranking changes', () => {
  const [first, second] = mockReport.ranking;
  const proposing = (ranking: typeof mockReport.ranking) =>
    serve({
      [`/api/reports/${id}/watch`]: () =>
        Response.json({
          ...state,
          proposal: { ...state.proposal!, report: { ...mockReport, ranking } },
        }),
    });
  const changes = async () => {
    const watch = await panel();
    return within(await within(watch).findByRole('list', { name: 'Ranking changes' }))
      .getAllByRole('listitem')
      .map((item) => item.textContent);
  };

  it('says which packages move', async () => {
    proposing([
      { ...second!, rank: 1 },
      { ...first!, rank: 2 },
    ]);
    renderAt(`/reports/${id}`);

    expect(await changes()).toEqual([
      'react-datepicker moves from 2 to 1',
      'react-day-picker moves from 1 to 2',
    ]);
  });

  it('says which package is new and which is no longer ranked', async () => {
    proposing([{ ...first!, rank: 1, name: 'undici', version: '7.0.0' }, second!]);
    renderAt(`/reports/${id}`);

    expect(await changes()).toEqual([
      'undici is new at 1',
      'react-day-picker is no longer ranked (was 1)',
    ]);
  });

  it('says when a package keeps its rank on another version', async () => {
    proposing([{ ...first!, version: '9.12.0' }, second!]);
    renderAt(`/reports/${id}`);

    expect(await changes()).toEqual(['react-day-picker stays 1st, from 9.11.1 to 9.12.0']);
  });

  it('shows no list when nothing changes', async () => {
    proposing(mockReport.ranking);
    renderAt(`/reports/${id}`);

    const watch = await panel();
    await within(watch).findByText('Show the proposed version');
    expect(within(watch).queryByRole('list', { name: 'Ranking changes' })).not.toBeInTheDocument();
  });
});
