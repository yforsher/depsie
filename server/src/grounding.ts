import type { EvidenceRef } from 'shared';
import { AiError } from './openrouter.js';
import type { PackageData } from './packageData.js';

// The grounding rules shared by the report and the chat: the model names a package and a field
// (`group.key`, for example `npm.license`), each reference must match data that was fetched, and
// source, page and fetch date are filled in by code, so the model cannot get them wrong.

// READMEs are the bulk of what the model reads; a cap keeps the cost bounded.
export const README_MAX_CHARS = 4000;

export const GROUPS = [
  'npm',
  'readme',
  'downloads',
  'dependencies',
  'project',
  'vulnerabilities',
  'github',
] as const satisfies Exclude<keyof PackageData, 'name' | 'version'>[];
export type Group = (typeof GROUPS)[number];

// The source groups fetched for one package: all of them for the report and getPackageData, only
// `vulnerabilities` for checkVulnerabilities.
export type FetchedGroups = Partial<Pick<PackageData, Group>>;

export interface ModelRef {
  package: string;
  field: string;
}

// What the model sees for one package, per source group: its data, or the reason it is
// unavailable. Evidence references are checked against these same fields.
export function promptFields(pkg: FetchedGroups) {
  const fields: Record<string, object> = {};
  for (const group of GROUPS) {
    const result = pkg[group];
    if (!result) continue;
    fields[group] = 'data' in result ? result.data : { unavailable: result.unavailable };
  }
  if (pkg.readme && 'data' in pkg.readme) {
    fields.readme = { text: pkg.readme.data.text.slice(0, README_MAX_CHARS) };
  }
  return fields;
}

export function wasFetched(ref: ModelRef, packages: Map<string, FetchedGroups>) {
  const pkg = packages.get(ref.package);
  const [group = '', key = ''] = ref.field.split('.', 2);
  const fields = pkg && promptFields(pkg)[group];
  return fields !== undefined && key in fields;
}

// For a reference wasFetched() accepted: the source, page and fetch date of its group.
export function toEvidence(ref: ModelRef, packages: Map<string, FetchedGroups>): EvidenceRef {
  const [group] = ref.field.split('.', 1);
  const { source, page, fetchedAt } = packages.get(ref.package)![group as Group]!;
  return { package: ref.package, field: ref.field, source, url: page, fetchedAt };
}

const sameField = (a: ModelRef, b: ModelRef) => a.package === b.package && a.field === b.field;

// A chat reply may cite a field fetched in its turn or the evidence already in the report version
// the model was given; fresh data wins. Any other reference rejects the whole reply, listing all.
export function groundReply(
  refs: ModelRef[],
  fetched: Map<string, FetchedGroups>,
  versionEvidence: EvidenceRef[],
  modelOutput: string,
): EvidenceRef[] {
  const invalid = refs.filter(
    (ref) => !wasFetched(ref, fetched) && !versionEvidence.some((e) => sameField(e, ref)),
  );
  if (invalid.length > 0) {
    const list = invalid.map((ref) => `${ref.package} ${ref.field}`).join(', ');
    throw new AiError('chat', `Reply cites data that was not fetched: ${list}`, modelOutput);
  }
  return refs.map((ref) =>
    wasFetched(ref, fetched)
      ? toEvidence(ref, fetched)
      : versionEvidence.find((e) => sameField(e, ref))!,
  );
}
