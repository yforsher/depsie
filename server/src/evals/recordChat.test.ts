import type { OwnedReport } from 'shared';
import { describe, expect, it } from 'vitest';
import { ToolError } from '../tools.js';
import { recordFixture } from './recordChat.js';

const owned = {
  report: { ranking: [{ name: 'dayjs' }, { name: 'luxon' }], rejected: [{ name: 'gone' }] },
} as unknown as OwnedReport;

describe('recordFixture', () => {
  it('records each package tool result of every ranked and rejected package, keyed by tool and name', async () => {
    const calls: unknown[] = [];
    const fixture = await recordFixture(owned, async (name, input) => {
      calls.push([name, input]);
      const pkg = (input as { name: string }).name;
      if (pkg === 'gone') throw new ToolError('not_found', `Package not found on npm: ${pkg}`);
      return `${name} of ${pkg}`;
    });

    expect(fixture.owned).toBe(owned);
    expect(fixture.results).toEqual({
      'getPackageData dayjs': 'getPackageData of dayjs',
      'checkVulnerabilities dayjs': 'checkVulnerabilities of dayjs',
      'getPackageData luxon': 'getPackageData of luxon',
      'checkVulnerabilities luxon': 'checkVulnerabilities of luxon',
    });
    expect(calls).toContainEqual(['getPackageData', { name: 'gone' }]);
  });

  it('stops on any other error', async () => {
    await expect(
      recordFixture(owned, async () => {
        throw new Error('npm is down');
      }),
    ).rejects.toThrow('npm is down');
  });
});
