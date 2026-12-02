import { describe, expect, it } from 'vitest';
import { dataAge, filterDependencies, reportRequestSchema, STALE_AFTER_DAYS } from './index';

const valid = { need: 'validate forms', framework: 'React' };

describe('reportRequestSchema', () => {
  it('accepts need and framework without dependencies', () => {
    expect(reportRequestSchema.parse(valid)).toEqual(valid);
  });

  it('accepts dependencies with names and ranges', () => {
    const request = { ...valid, dependencies: [{ name: 'react', range: '^19.0.0' }] };
    expect(reportRequestSchema.parse(request)).toEqual(request);
  });

  it('trims the need', () => {
    expect(reportRequestSchema.parse({ ...valid, need: '  validate forms  ' }).need).toBe(
      'validate forms',
    );
  });

  it('rejects an empty need', () => {
    expect(reportRequestSchema.safeParse({ ...valid, need: '   ' }).success).toBe(false);
  });

  it('rejects a need over 500 characters', () => {
    expect(reportRequestSchema.safeParse({ ...valid, need: 'a'.repeat(501) }).success).toBe(false);
    expect(reportRequestSchema.safeParse({ ...valid, need: 'a'.repeat(500) }).success).toBe(true);
  });

  it.each([
    'Next.js',
    'React Native',
    'Nuxt',
    'Solid',
    'Express',
    'Fastify',
    'NestJS',
    'No framework',
  ])('accepts %s', (framework) => {
    expect(reportRequestSchema.safeParse({ ...valid, framework }).success).toBe(true);
  });

  it.each(['Ember', 'None'])('rejects the framework %s', (framework) => {
    expect(reportRequestSchema.safeParse({ ...valid, framework }).success).toBe(false);
  });

  it('rejects more than 200 dependencies', () => {
    const dependencies = Array.from({ length: 201 }, (_, i) => ({ name: `pkg${i}`, range: '1' }));
    expect(reportRequestSchema.safeParse({ ...valid, dependencies }).success).toBe(false);
    expect(
      reportRequestSchema.safeParse({ ...valid, dependencies: dependencies.slice(0, 200) }).success,
    ).toBe(true);
  });

  it('rejects oversized dependency names and ranges', () => {
    const longName = [{ name: 'a'.repeat(215), range: '1' }];
    const longRange = [{ name: 'react', range: '1'.repeat(101) }];
    expect(reportRequestSchema.safeParse({ ...valid, dependencies: longName }).success).toBe(false);
    expect(reportRequestSchema.safeParse({ ...valid, dependencies: longRange }).success).toBe(
      false,
    );
  });
});

describe('dataAge', () => {
  const fetched = '2026-11-01T12:00:00.000Z';
  const after = (ms: number) => new Date(Date.parse(fetched) + ms);
  const days = (n: number) => n * 24 * 60 * 60 * 1000;

  it.each([
    [0, false],
    [6, false],
    [7, true],
    [30, true],
  ])('at %i days is stale: %s', (n, stale) => {
    expect(dataAge(fetched, after(days(n)))).toEqual({ days: n, stale });
  });

  it('counts whole days, so 6 days and 23 hours is 6', () => {
    expect(dataAge(fetched, after(days(7) - 60 * 60 * 1000))).toEqual({ days: 6, stale: false });
  });

  it('warns from STALE_AFTER_DAYS', () => {
    expect(STALE_AFTER_DAYS).toBe(7);
  });
});

describe('filterDependencies', () => {
  it('sends unscoped registry packages', () => {
    const result = filterDependencies([{ name: 'react', range: '^19.0.0' }]);

    expect(result.sent).toEqual([{ name: 'react', range: '^19.0.0' }]);
    expect(result.skipped).toEqual([]);
  });

  it('sends scoped packages whose scope is in the allowlist', () => {
    const result = filterDependencies([{ name: '@tanstack/react-query', range: '^5.0.0' }]);

    expect(result.sent).toHaveLength(1);
  });

  it.each([
    '@nuxtjs/tailwindcss',
    '@react-native-community/netinfo',
    '@solid-primitives/storage',
    '@solidjs/router',
  ])('sends %s', (name) => {
    expect(filterDependencies([{ name, range: '^1.0.0' }]).sent).toHaveLength(1);
  });

  it('skips scoped packages whose scope is not allowed', () => {
    const result = filterDependencies([{ name: '@acme/internal-ui', range: '^1.0.0' }]);

    expect(result.sent).toEqual([]);
    expect(result.skipped).toEqual([
      { name: '@acme/internal-ui', range: '^1.0.0', reason: 'scope-not-allowed' },
    ]);
  });

  it('sends scoped packages whose scope was added in settings', () => {
    const result = filterDependencies([{ name: '@acme/internal-ui', range: '^1.0.0' }], ['@acme']);

    expect(result.sent).toHaveLength(1);
  });

  it.each(['^1.2.3', '~1.2.0', '1.x', '>=2 <3', '*', '1.2.3', 'latest', 'next'])(
    'sends the registry range %s',
    (range) => {
      expect(filterDependencies([{ name: 'pkg', range }]).sent).toHaveLength(1);
    },
  );

  it.each([
    'git+ssh://git@git.internal.example:team/pkg.git',
    'git://github.com/user/pkg.git',
    'github:user/pkg',
    'file:../local-pkg',
    'link:../local-pkg',
    'workspace:*',
    'https://packages.internal.example/pkg.tgz',
    'http://10.0.0.5/pkg.tgz',
    'user/repo',
  ])('skips the non-registry range %s', (range) => {
    const result = filterDependencies([{ name: 'pkg', range }]);

    expect(result.sent).toEqual([]);
    expect(result.skipped).toEqual([{ name: 'pkg', range, reason: 'non-registry' }]);
  });
});
