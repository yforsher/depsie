import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { RankedCandidate, WatchFinding } from 'shared';
import { approveProposal, dismissProposal, fetchWatch, setWatch } from '../api';
import { formatDate } from '../reportFormat';
import { ReportView } from './ReportView';

// The watch of the latest version of an owner's report (agents plan, Part 5): the switch, the
// findings with their fetched facts, and a pending proposal to approve or dismiss. Nothing here
// changes the report until Approve. `ranking` is the latest version's, to compare the proposal with.
export function WatchPanel({ id, ranking }: { id: string; ranking: RankedCandidate[] }) {
  const queryClient = useQueryClient();
  const watch = useQuery({ queryKey: ['watch', id], queryFn: () => fetchWatch(id) });
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ['watch', id] });
    await queryClient.invalidateQueries({ queryKey: ['reports'] });
  };
  const approve = useMutation({
    mutationFn: () => approveProposal(id),
    onSuccess: async (next) => {
      queryClient.setQueryData(['report', id, undefined], next);
      await queryClient.invalidateQueries({ queryKey: ['report', id] });
      await refresh();
    },
  });
  const dismiss = useMutation({ mutationFn: () => dismissProposal(id), onSuccess: refresh });
  const error = watch.error ?? approve.error ?? dismiss.error;
  const open = watch.data?.findings.filter((f) => f.status === 'open') ?? [];
  const proposal = watch.data?.proposal;

  return (
    <section className="panel stack watch-panel" aria-label="Watch">
      <h3>Watch</h3>
      {watch.data && <WatchSwitch id={id} enabled={watch.data.enabled} label="Watch this report" />}
      <p className="hint">
        Checks the ranked packages daily for new high or critical vulnerabilities, deprecations and
        a year without a release, and proposes a new version when something changes.
      </p>
      {byPackage(open).map((findings) => (
        <FindingGroup key={`${findings[0]!.package}@${findings[0]!.version}`} findings={findings} />
      ))}
      {proposal && (
        <>
          <p>Proposed version, made on {formatDate(proposal.createdAt)}:</p>
          <RankingChanges from={ranking} to={proposal.report.ranking} />
          <details>
            <summary>Show the proposed version</summary>
            <ReportView report={proposal.report} />
          </details>
          <div className="watch-actions">
            <button
              type="button"
              disabled={approve.isPending || dismiss.isPending}
              onClick={() => approve.mutate()}
            >
              Approve
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={approve.isPending || dismiss.isPending}
              onClick={() => dismiss.mutate()}
            >
              Dismiss
            </button>
          </div>
        </>
      )}
      {error && (
        <p className="errors" role="alert">
          {error.message}
        </p>
      )}
    </section>
  );
}

// How the proposal's ranking differs from the latest version's, one line per package whose place or
// version changes; nothing when none does.
function RankingChanges({ from, to }: { from: RankedCandidate[]; to: RankedCandidate[] }) {
  const lines = rankingChanges(from, to);
  if (lines.length === 0) return null;
  return (
    <ul className="watch-ranking" aria-label="Ranking changes">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

function rankingChanges(from: RankedCandidate[], to: RankedCandidate[]) {
  const lines: string[] = [];
  for (const next of to) {
    const before = from.find((c) => c.name === next.name);
    if (!before) lines.push(`${next.name} is new at ${next.rank}`);
    else if (before.rank !== next.rank)
      lines.push(`${next.name} moves from ${before.rank} to ${next.rank}`);
    else if (before.version !== next.version)
      lines.push(
        `${next.name} stays ${ordinal(next.rank)}, from ${before.version} to ${next.version}`,
      );
  }
  for (const before of from)
    if (!to.some((c) => c.name === before.name))
      lines.push(`${before.name} is no longer ranked (was ${before.rank})`);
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

// One package version: named once, with each source's fetch date once, then its findings.
function FindingGroup({ findings }: { findings: WatchFinding[] }) {
  const { package: name, version } = findings[0]!;
  const allBefore = findings.every((f) => f.alreadyThere);
  // Each source and fetch date once; every card links to its own page at that source.
  const sources = [
    ...new Set(findings.map(({ facts: f }) => `${f.source}, fetched ${formatDate(f.fetchedAt)}.`)),
  ];
  return (
    <section className="watch-group" aria-label={`${name} ${version}`}>
      <details open>
        <summary className="watch-group-head">
          <h4>{`${name} ${version}`}</h4>
          <span className="watch-count">{countText(findings)}</span>
        </summary>
        <GroupVerdict findings={findings} />
        <p className="hint">
          {sources.map((s) => (
            <span key={s} className="watch-source">
              {s}
            </span>
          ))}
          {allBefore && <span className="watch-source">{ALREADY_THERE}.</span>}
        </p>
        <ul className="watch-findings">
          {findings.map((finding) => (
            <FindingItem
              key={finding.id}
              finding={finding}
              showBefore={!allBefore}
              showLatest={latestOf(findings)?.showTags ?? false}
              showProposal={proposalMixed(findings)}
            />
          ))}
        </ul>
      </details>
    </section>
  );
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

// The group's leading line, written by code from the findings' facts, never by the model: "Update
// to" when the latest version fixes at least one, with how many it fixes and adds; or that it
// still has them all. Then what a pending proposal ranks for the package.
function GroupVerdict({ findings }: { findings: WatchFinding[] }) {
  const { package: name, version } = findings[0]!;
  const latest = latestOf(findings);
  return (
    <>
      {latest && (
        <p
          className={`watch-verdict watch-verdict-${latest.tone} ${toneClass[latest.tone]}`}
          role="note"
        >
          {latest.tone !== 'plain' && (
            <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
              {latest.tone === 'clean' ? (
                <path d="m3 8.5 3 3 7-7" />
              ) : (
                <path d="M8 1.5 15 14H1L8 1.5Zm0 4v4m0 2v.5" />
              )}
            </svg>
          )}
          <span>
            <strong>{headline(name, latest)}</strong> <span>{details(version, latest)}</span>
          </span>
        </p>
      )}
      <ProposalLine findings={findings} />
    </>
  );
}

type Latest = NonNullable<ReturnType<typeof latestOf>>;

function headline(name: string, latest: Latest) {
  const { version, vulnerabilities, added } = latest;
  if (latest.fixed === 0) {
    const all = latest.total === 1 ? 'it' : `all ${latest.total}`;
    return `${name} ${version}, the latest version, still has ${all}.`;
  }
  if (vulnerabilities.length === 0) return `Update to ${name} ${version}.`;
  const n = vulnerabilities.length;
  const fixedCount = vulnerabilities.filter((f) => !f.facts.latest!.stillHas).length;
  const fixes =
    fixedCount < n
      ? `it fixes ${fixedCount} of these ${n} vulnerabilities`
      : n === 1
        ? 'it fixes this vulnerability'
        : `it fixes all ${n} vulnerabilities`;
  const adds =
    added === undefined
      ? ''
      : added === 0
        ? ' and adds no high or critical one'
        : `, but has ${added} new high or critical ${added === 1 ? 'one' : 'ones'}`;
  return `Update to ${name} ${version}: ${fixes}${adds}.`;
}

function details(recorded: string, latest: Latest) {
  if (latest.fixed === 0) return '';
  const stillThere = latest.vulnerabilities.filter((f) => f.facts.latest!.stillHas).length;
  return [
    stillThere > 0 && `${stillThere} ${stillThere === 1 ? 'is' : 'are'} still there, marked below.`,
    latest.deprecation &&
      `${latest.version} ${latest.deprecation.facts.latest!.stillHas ? 'is deprecated too' : 'is not deprecated'}.`,
    major(latest.version) !== major(recorded) && `This is a major version change from ${recorded}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

function ProposalLine({ findings }: { findings: WatchFinding[] }) {
  const { package: name } = findings[0]!;
  const answers = findings.flatMap((f) => (f.proposal ? [f.proposal] : []));
  if (answers.length === 0) return null;
  const ranked = answers[0]!.version;
  if (!ranked) return <p className="hint">{`The proposed version does not rank ${name}.`}</p>;
  const still = answers.filter((a) => a.stillHas).length;
  const has =
    still === 0
      ? 'which has none of these.'
      : `which still has ${still} of these ${answers.length}.`;
  return <p className="hint">{`The proposed version ranks ${name} ${ranked}, ${has}`}</p>;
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
