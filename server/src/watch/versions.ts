import type { Report } from 'shared';
import type { PackageData } from '../packageData.js';
import { snapshotOf } from './facts.js';
import { closeFindings, deleteProposal, saveSnapshot } from './store.js';

// Every new version of a signed-in report (agents plan, Part 5). It is the new baseline: a pending
// proposal, built from an older version, is dropped and open findings are closed. While the watch
// flag is on for the owner, the version's facts become the snapshot, from the data already fetched.
export async function watchNewVersion(
  reportId: string,
  userId: string,
  version: number,
  report: Report,
  packages: PackageData[],
  watchOn: boolean,
) {
  await deleteProposal(reportId, userId);
  await closeFindings(reportId, userId);
  if (watchOn) await saveSnapshot(reportId, userId, version, snapshotOf(report, packages));
}
