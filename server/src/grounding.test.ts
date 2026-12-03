import type { EvidenceRef } from 'shared';
import { describe, expect, it } from 'vitest';
import { type FetchedGroups, groundReply, wasFetched } from './grounding.js';
import { AiError } from './openrouter.js';

const osv = {
  source: 'OSV' as const,
  url: 'https://api.osv.dev/v1/query',
  page: 'https://osv.dev/list?ecosystem=npm&q=dayjs',
  fetchedAt: '2026-12-03T10:00:00.000Z',
  data: { known: [] },
};
const npm = {
  source: 'npm' as const,
  url: 'https://registry.npmjs.org/luxon',
  page: 'https://www.npmjs.com/package/luxon/v/3.7.2',
  fetchedAt: '2026-12-03T10:00:01.000Z',
  data: { license: 'MIT' },
};
// dayjs fetched only by checkVulnerabilities, luxon by getPackageData (its npm group here).
const fetched = new Map<string, FetchedGroups>([
  ['dayjs', { vulnerabilities: osv }],
  ['luxon', { npm } as FetchedGroups],
]);
const saved: EvidenceRef[] = [
  {
    package: 'dayjs',
    field: 'npm.versionReleaseDate',
    source: 'npm',
    url: 'https://www.npmjs.com/package/dayjs/v/1.11.13',
    fetchedAt: '2026-11-25T09:00:00.000Z',
  },
];

describe('wasFetched', () => {
  it('accepts a field of a group fetched for the package and refuses any other', () => {
    expect(wasFetched({ package: 'dayjs', field: 'vulnerabilities.known' }, fetched)).toBe(true);
    expect(wasFetched({ package: 'dayjs', field: 'npm.license' }, fetched)).toBe(false);
    expect(wasFetched({ package: 'luxon', field: 'npm.missing' }, fetched)).toBe(false);
    expect(wasFetched({ package: 'moment', field: 'npm.license' }, fetched)).toBe(false);
  });
});

describe('groundReply', () => {
  it("fills in a fetched field's source, page and fetch date", () => {
    expect(
      groundReply([{ package: 'dayjs', field: 'vulnerabilities.known' }], fetched, [], ''),
    ).toEqual([
      {
        package: 'dayjs',
        field: 'vulnerabilities.known',
        source: 'OSV',
        url: osv.page,
        fetchedAt: osv.fetchedAt,
      },
    ]);
  });

  it("accepts the report version's own evidence with its saved source and date", () => {
    expect(
      groundReply([{ package: 'dayjs', field: 'npm.versionReleaseDate' }], fetched, saved, ''),
    ).toEqual(saved);
  });

  it("prefers the turn's fresh data to the version's evidence for the same field", () => {
    const savedLicense = { ...saved[0]!, package: 'luxon', field: 'npm.license' };
    expect(
      groundReply([{ package: 'luxon', field: 'npm.license' }], fetched, [savedLicense], ''),
    ).toEqual([
      {
        package: 'luxon',
        field: 'npm.license',
        source: 'npm',
        url: npm.page,
        fetchedAt: npm.fetchedAt,
      },
    ]);
  });

  it('refuses every reference that was neither fetched nor in the version, in one error', () => {
    const refs = [
      { package: 'dayjs', field: 'github.stars' },
      { package: 'moment', field: 'npm.license' },
    ];
    expect(() => groundReply(refs, fetched, saved, '{"raw":true}')).toThrow(
      new AiError(
        'chat',
        'Reply cites data that was not fetched: dayjs github.stars, moment npm.license',
        '{"raw":true}',
      ),
    );
  });
});
