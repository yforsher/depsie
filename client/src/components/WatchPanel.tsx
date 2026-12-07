import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { OwnedReport, RankedCandidate, WatchFinding } from 'shared';
import { approveProposal, dismissProposal, fetchWatch, setWatch, updatePackages } from '../api';
import { formatDate } from '../reportFormat';
import { Loader } from './Loader';
import { ClaimText, ReportView } from './ReportView';

// The watch of the latest version of an owner's report (agents plan, Part 5): the switch, a pending
// proposal first, then each package's findings with what updating it fixes. Nothing here changes
// the report until Approve or Update the current packages. `ranking` is the latest version's, to
// compare the proposal with.
export function WatchPanel({ id, ranking }: { id: string; ranking: RankedCandidate[] }) {
  const queryClient = useQueryClient();
  const watch = useQuery({ queryKey: ['watch', id], queryFn: () => fetchWatch(id) });
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['watch', id] });
    await queryClient.invalidateQueries({ queryKey: ['reports'] });
  };
  // Approve and update both make the next version, which becomes the page's data.
  const showVersion = async (next: OwnedReport) => {
    queryClient.setQueryData(['report', id, undefined], next);
    await queryClient.invalidateQueries({ queryKey: ['report', id] });
    await refresh();
  };
  const approve = useMutation({ mutationFn: () => approveProposal(id), onSuccess: showVersion });
  const update = useMutation({ mutationFn: () => updatePackages(id), onSuccess: showVersion });
  const dismiss = useMutation({ mutationFn: () => dismissProposal(id), onSuccess: refresh });
  const busy = approve.isPending || dismiss.isPending || update.isPending;
  // What a running action waits for: an update makes a comparison call, which can take a minute.
  const running = update.isPending
    ? {
        label: 'Updating the current packages',
        caption: 'Comparing the current packages at their latest versions. This can take a minute.',
      }
    : approve.isPending
      ? { label: 'Saving the new version', caption: 'Saving the new version.' }
      : dismiss.isPending
        ? { label: 'Dismissing the proposal', caption: 'Dismissing the proposal.' }
        : null;
  const error = watch.error ?? approve.error ?? dismiss.error ?? update.error;
  const open = watch.data?.findings.filter((f) => f.status === 'open') ?? [];
  const proposal = watch.data?.proposal;
  const groups = byPackage(open);
  // With no open finding there is no update to merge with, so the proposal stands alone.
  const merged =
    !!proposal && groups.length > 0 && agrees(ranking, proposal.report.ranking, groups);
  const decide = (approveLabel: string) =>
    proposal && (
      <>
        <RankingChanges from={ranking} to={proposal.report.ranking} />
        <p className="hint">Proposed on {formatDate(proposal.createdAt)}.</p>
        <details>
          <summary>Show the full comparison</summary>
          <ReportView report={proposal.report} />
        </details>
        <div className="watch-actions">
          <button type="button" disabled={busy} onClick={() => approve.mutate()}>
            {approveLabel}
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => dismiss.mutate()}
          >
            Dismiss
          </button>
        </div>
      </>
    );
  // It updates every ranked package, so it is offered once: in the first group it helps.
  const updateAt = groups.findIndex((findings) => (latestOf(findings)?.fixed ?? 0) > 0);

  return (
    <>
      {/* Outside the panel, so the panel's dimming does not dim it. */}
      {running && <Loader label={running.label} caption={running.caption} />}
      <section className="panel stack watch-panel" aria-label="Watch" aria-busy={busy}>
        <h3>Watch</h3>
        {watch.data && (
          <WatchSwitch id={id} enabled={watch.data.enabled} label="Watch this report" />
        )}
        <p className="hint">
          Checks the ranked packages daily for new high or critical vulnerabilities, deprecations
          and a year without a release, and proposes a new version when something changes.
        </p>
        {proposal && !merged && (
          <section className="watch-proposal" aria-label="Proposal">
            <h4>{proposalHeadline(ranking, proposal.report.ranking)}</h4>
            {proposal.report.summary && (
              <p>
                <ClaimText claim={proposal.report.summary} />
              </p>
            )}
            {decide('Approve the new ranking')}
          </section>
        )}
        {groups.map((findings, i) => (
          <FindingGroup
            key={`${findings[0]!.package}@${findings[0]!.version}`}
            findings={findings}
            merged={merged}
            update={
              merged
                ? i === 0 && decide('Approve the update')
                : i === updateAt && (
                    <button type="button" disabled={busy} onClick={() => update.mutate()}>
                      Update the current packages
                    </button>
                  )
            }
          />
        ))}
        {error && (
          <p className="errors" role="alert">
            {error.message}
          </p>
        )}
      </section>
    </>
  );
}

// The proposal is the update itself: the same package first, and every package with findings ranked
// at the latest version its findings name. Then the card shows one recommendation.
function agrees(from: RankedCandidate[], to: RankedCandidate[], groups: WatchFinding[][]) {
  const top = (ranking: RankedCandidate[]) => ranking.find((c) => c.rank === 1)?.name;
  if (top(from) !== top(to)) return false;
  return groups.every((findings) => {
    const latest = latestOf(findings);
    const ranked = to.find((c) => c.name === findings[0]!.package);
    // Only an update that fixes something is one: a latest version that still has it is no update.
    return latest !== null && latest.fixed > 0 && ranked?.version === latest.version;
  });
}

// What the proposal recommends, from the two rankings: "ranks first" is the comparison's rank 1,
// never our own judgement of which package is better.
function proposalHeadline(from: RankedCandidate[], to: RankedCandidate[]) {
  const top = to.find((c) => c.rank === 1)!;
  return from.find((c) => c.rank === 1)?.name === top.name
    ? `${top.name} still ranks first in a fresh comparison`
    : `A different package now ranks first: ${top.name} ${top.version}`;
}

// How the proposal's ranking differs from the latest version's, one line per package whose place or
// version changes; nothing when none does.
function RankingChanges({ from, to }: { from: RankedCandidate[]; to: RankedCandidate[] }) {
  const lines = rankingChanges(from, to);
  if (lines.length === 0) return null;
  return (
    <div>
      <p className="watch-ranking-title">How the ranking changes</p>
      <ul className="watch-ranking" aria-label="Ranking changes">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

function rankingChanges(from: RankedCandidate[], to: RankedCandidate[]) {
  const lines: string[] = [];
  for (const next of to) {
    const before = from.find((c) => c.name === next.name);
    const now = ordinal(next.rank);
    if (!before) lines.push(`${next.name} is new and ranks ${now}`);
    else if (before.rank !== next.rank) {
      const way = next.rank < before.rank ? 'rises' : 'drops';
      lines.push(`${next.name} ${way} from ${ordinal(before.rank)} to ${now}`);
    } else if (before.version !== next.version)
      lines.push(`${next.name} stays ${now}, updated from ${before.version} to ${next.version}`);
  }
  for (const before of from)
    if (!to.some((c) => c.name === before.name))
      lines.push(`${before.name} is no longer ranked (it was ${ordinal(before.rank)})`);
  return lines;
}

// A report ranks at most 5 packages.
function ordinal(rank: number) {
  return `${rank}${['th', 'st', 'nd', 'rd'][rank] ?? 'th'}`;
}

const ALREADY_THERE = 'Already there when the watch started';

// The findings of each package version together, in the order they came.
function byPackage(findings: WatchFinding[]) {
  const groups = new Map<string, WatchFinding[]>();
  for (const f of findings) {
    const key = `${f.package}@${f.version}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  return [...groups.values()];
}

// One package version: named once, its update line, each source's fetch date once, then its
// findings folded under what the update fixes.
function FindingGroup(props: { findings: WatchFinding[]; merged: boolean; update: ReactNode }) {
  const { findings, merged, update } = props;
  const { package: name, version } = findings[0]!;
  const allBefore = findings.every((f) => f.alreadyThere);
  const latest = latestOf(findings);
  // Each source and fetch date once; every card links to its own page at that source.
  const sources = [
    ...new Set(findings.map(({ facts: f }) => `${f.source}, fetched ${formatDate(f.fetchedAt)}.`)),
  ];
  return (
    <section className="watch-group" aria-label={`${name} ${version}`}>
      <div className="watch-group-head">
        <h4>{`${name} ${version}`}</h4>
        <span className="watch-count">{countText(findings)}</span>
      </div>
      {latest && <GroupVerdict name={name} recorded={version} latest={latest} merged={merged} />}
      {update}
      <p className="hint">
        {sources.map((s) => (
          <span key={s} className="watch-source">
            {s}
          </span>
        ))}
        {allBefore && <span className="watch-source">{ALREADY_THERE}.</span>}
      </p>
      <details>
        <summary>{foldLabel(findings, latest)}</summary>
        <ul className="watch-findings">
          {findings.map((finding) => (
            <FindingItem
              key={finding.id}
              finding={finding}
              showBefore={!allBefore}
              showLatest={latest?.showTags ?? false}
              showProposal={proposalMixed(findings)}
            />
          ))}
        </ul>
      </details>
    </section>
  );
}

// "11 advisories fixed" when the latest version fixes them all, else just how many.
function foldLabel(findings: WatchFinding[], latest: Latest | null) {
  const n = findings.length;
  const advisories = findings.every((f) => f.kind === 'vulnerability');
  const noun = advisories
    ? n === 1
      ? 'advisory'
      : 'advisories'
    : n === 1
      ? 'finding'
      : 'findings';
  const fixesAll = latest !== null && latest.total === n && latest.still === 0;
  return `${n} ${noun}${fixesAll ? ' fixed' : ''}`;
}

// What the latest version does about a group's findings, from their fetched facts. OSV not listing
// a vulnerability for the latest version is what OSV records as fixed there.
function latestOf(findings: WatchFinding[]) {
  const known = findings.filter((f) => f.facts.latest);
  if (known.length === 0) return null;
  const still = known.filter((f) => f.facts.latest!.stillHas).length;
  const fixed = known.length - still;
  const vulnerabilities = known.filter((f) => f.kind === 'vulnerability');
  // Per package, so any finding's count is the group's; unknown if a finding predates it.
  const counts = vulnerabilities.map((f) => f.facts.latest!.added);
  const added = counts.length > 0 && !counts.includes(undefined) ? counts[0] : undefined;
  // The line speaks for every card only when every finding has the latest version's answer.
  const coversAll = known.length === findings.length;
  const fixesAll = coversAll && still === 0;
  // Fixes all but the added count is unknown (raised before it was kept): neither clean nor a
  // warning, so the line states plain facts.
  const tone: 'clean' | 'mixed' | 'none' | 'plain' =
    fixed === 0
      ? 'none'
      : fixesAll && (vulnerabilities.length === 0 || added === 0)
        ? 'clean'
        : fixesAll && added === undefined
          ? 'plain'
          : 'mixed';
  return {
    version: known[0]!.facts.latest!.version,
    still,
    fixed,
    total: known.length,
    vulnerabilities,
    added,
    deprecation: known.find((f) => f.kind === 'deprecation'),
    tone,
    showTags: !coversAll || (still > 0 && fixed > 0),
  };
}

// A card says whether the proposal has it only when the group's line cannot say it for all.
function proposalMixed(findings: WatchFinding[]) {
  const ranked = findings.filter((f) => f.proposal?.version);
  const still = ranked.filter((f) => f.proposal!.stillHas).length;
  return still > 0 && still < ranked.length;
}

const major = (version: string) => version.split('.')[0];

const toneClass = { clean: 'status-ok', mixed: 'status-warning', none: 'status-danger', plain: '' };

// The group's leading line, written by code from the findings' facts, never by the model: "If you
// keep <package>: update to <latest>" when the latest version fixes at least one, with a checklist
// of what it fixes and adds; or that it still has them all. A pending proposal is said in the
// proposal block.
function GroupVerdict(props: { name: string; recorded: string; latest: Latest; merged: boolean }) {
  const { name, recorded, latest, merged } = props;
  const checks = checklist(recorded, latest);
  return (
    <div
      className={`watch-verdict watch-verdict-${latest.tone} ${toneClass[latest.tone]}`}
      role="note"
    >
      <strong>
        {latest.fixed === 0
          ? `${name} ${latest.version}, the latest version, still has ${latest.total === 1 ? 'it' : `all ${latest.total}`}.`
          : merged
            ? `Update ${name} to ${latest.version}`
            : `If you keep ${name}: update to ${latest.version}`}
      </strong>
      {checks.length > 0 && (
        <ul className="watch-checklist">
          {checks.map(({ text, level }) => (
            <li key={text} className={levelClass[level]}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                {levelIcon[level]}
              </svg>
              <span>{text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Latest = NonNullable<ReturnType<typeof latestOf>>;

// ok: a check mark; risk: the warning sign; info: a caution that is no risk in itself (a major
// version may need code changes), so it does not look like one.
type Level = 'ok' | 'risk' | 'info';
const levelClass = { ok: 'status-ok', risk: 'status-warning', info: 'watch-check-info' };
const levelIcon = {
  ok: <path d="m3 8.5 3 3 7-7" />,
  risk: <path d="M8 1.5 15 14H1L8 1.5Zm0 4v4m0 2v.5" />,
  info: <path d="M8 1.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Zm0 6v4m0-6.5v.5" />,
};

// What updating changes, each item a fetched fact; the added count is left out when unknown.
function checklist(recorded: string, latest: Latest) {
  if (latest.fixed === 0) return [];
  const { vulnerabilities, added } = latest;
  const n = vulnerabilities.length;
  const fixed = vulnerabilities.filter((f) => !f.facts.latest!.stillHas).length;
  const items: { text: string; level: Level }[] = [];
  if (n > 0) {
    items.push(
      fixed < n
        ? {
            text: `Fixes ${fixed} of these ${n} vulnerabilities; ${n - fixed} ${n - fixed === 1 ? 'is' : 'are'} still there, marked below`,
            level: 'risk',
          }
        : {
            text: n === 1 ? 'Fixes this vulnerability' : `Fixes all ${n} vulnerabilities`,
            level: 'ok',
          },
    );
    if (added !== undefined) {
      items.push(
        added === 0
          ? { text: 'Adds no high or critical vulnerability', level: 'ok' }
          : {
              text: `Adds ${added} new high or critical ${added === 1 ? 'vulnerability' : 'vulnerabilities'}`,
              level: 'risk',
            },
      );
    }
  }
  if (latest.deprecation) {
    const still = latest.deprecation.facts.latest!.stillHas;
    items.push({
      text: `${latest.version} ${still ? 'is deprecated too' : 'is not deprecated'}`,
      level: still ? 'risk' : 'ok',
    });
  }
  if (major(latest.version) !== major(recorded)) {
    items.push({
      text: `Major version change from ${recorded}: check the changelog`,
      level: 'info',
    });
  }
  return items;
}

function countText(findings: WatchFinding[]) {
  const vulnerabilities = findings.filter((f) => f.kind === 'vulnerability').length;
  return [
    vulnerabilities > 0 &&
      `${vulnerabilities} ${vulnerabilities === 1 ? 'vulnerability' : 'vulnerabilities'}`,
    findings.some((f) => f.kind === 'deprecation') && 'deprecated',
    findings.some((f) => f.kind === 'no_release') && 'no release for a year',
  ]
    .filter(Boolean)
    .join(', ');
}

// Each finding states only fetched facts: OSV's severity as given, or that it gives none, never a
// severity of our own; OSV's summary or npm's message quoted as fetched.
function FindingItem(props: {
  finding: WatchFinding;
  showBefore: boolean;
  showLatest: boolean;
  showProposal: boolean;
}) {
  const { finding, showBefore } = props;
  const { kind, key, facts } = finding;
  const { text, chip, tone } = describe(finding);
  const advisory = kind === 'vulnerability';
  return (
    <li className={`watch-finding watch-finding-${tone}`}>
      <p className="watch-finding-meta">
        <span className={`chip chip-${tone}`}>{chip}</span>
        {props.showLatest && facts.latest && <LatestTag {...facts.latest} />}
        {props.showProposal && finding.proposal?.version && (
          <span className={finding.proposal.stillHas ? 'status-danger' : 'status-ok'}>
            {finding.proposal.stillHas ? 'Still in the proposal' : 'Not in the proposal'}
          </span>
        )}
      </p>
      <p className={facts.summary || !advisory ? 'watch-finding-text' : 'watch-finding-text hint'}>
        {text}
      </p>
      <p className="watch-finding-meta">
        {advisory ? (
          // The advisory page shows the id and its aliases, such as a CVE id.
          <a
            href={`https://osv.dev/vulnerability/${encodeURIComponent(key)}`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${key} on OSV`}
            title={key}
          >
            OSV advisory
          </a>
        ) : (
          <a href={facts.page} target="_blank" rel="noopener noreferrer">
            {facts.source} page
          </a>
        )}
        {showBefore && finding.alreadyThere && <span>{ALREADY_THERE}</span>}
      </p>
    </li>
  );
}

function describe({ kind, facts }: WatchFinding) {
  // npm's message is the package author's own words, so it is quoted.
  if (kind === 'deprecation') {
    return { text: `"${facts.deprecated}"`, chip: 'Deprecated', tone: 'warning' };
  }
  if (kind === 'no_release') {
    return {
      text: `Latest release ${formatDate(facts.latestReleaseDate!)}`,
      chip: 'No release for a year',
      tone: 'warning',
    };
  }
  const severity = facts.severity?.toUpperCase();
  return {
    text: facts.summary ?? 'No summary given in OSV',
    chip: facts.severity ? sentenceCase(facts.severity) : 'No severity given in OSV',
    tone: severity === 'CRITICAL' ? 'critical' : severity ? 'danger' : 'warning',
  };
}

// OSV's severity as given, written "High" rather than "HIGH".
function sentenceCase(word: string) {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

// Whether the latest version still has it, as fetched; OSV not listing it there is OSV's "fixed".
function LatestTag({ version, stillHas }: { version: string; stillHas: boolean }) {
  return (
    <span className={`watch-latest ${stillHas ? 'status-danger' : 'status-ok'}`}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        {stillHas ? <path d="M8 1.5 15 14H1L8 1.5Zm0 4v4m0 2v.5" /> : <path d="m3 8.5 3 3 7-7" />}
      </svg>
      {stillHas ? `Still in ${version}` : `Fixed in ${version}`}
    </span>
  );
}

// The per-report switch, on the report page and in the reports list.
export function WatchSwitch(props: { id: string; enabled: boolean; label: string }) {
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => setWatch(props.id, enabled),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['watch', props.id] });
      await queryClient.invalidateQueries({ queryKey: ['reports'] });
    },
  });
  const checked = toggle.isPending ? toggle.variables : props.enabled;
  return (
    <label className="watch-switch">
      <input
        type="checkbox"
        checked={checked}
        disabled={toggle.isPending}
        onChange={(event) => toggle.mutate(event.target.checked)}
      />
      {props.label}
      {toggle.error && <span className="errors"> {toggle.error.message}</span>}
    </label>
  );
}
