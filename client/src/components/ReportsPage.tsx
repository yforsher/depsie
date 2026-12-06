import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReportSummary } from 'shared';
import { deleteReport, fetchReports } from '../api';
import { formatDate } from '../reportFormat';
import { DeleteButton } from './DeleteButton';
import { FrameworkIcon } from './FrameworkIcon';
import { Loader } from './Loader';
import { McpInvite } from './McpInvite';
import { WatchSwitch } from './WatchPanel';

// The signed-in user's saved reports, most recently updated first.
export function ReportsPage() {
  const reports = useQuery({ queryKey: ['reports'], queryFn: fetchReports });

  if (reports.isPending) return <Loader label="Loading reports" />;
  return (
    <main className="reports-page">
      <header className="stack">
        <h1 id="reports-title">Your reports</h1>
        <McpInvite place="reports" />
      </header>
      {reports.error && <p className="errors">{reports.error.message}</p>}
      {reports.data?.length === 0 && (
        <p className="hint">You have no saved reports yet. Reports you get are saved here.</p>
      )}
      {!!reports.data?.length && (
        <ul className="report-grid" aria-labelledby="reports-title">
          {reports.data.map((summary) => (
            <ReportCard key={summary.id} summary={summary} />
          ))}
        </ul>
      )}
    </main>
  );
}

// The whole card opens the report: the link stretches over it, and Delete sits above the link.
function ReportCard({ summary }: { summary: ReportSummary }) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => deleteReport(summary.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['reports'] }),
  });
  const versions = summary.versionCount === 1 ? '1 version' : `${summary.versionCount} versions`;

  return (
    <li className="report-card">
      <div className="report-card-head">
        <span className="framework-tile">
          <FrameworkIcon framework={summary.framework} />
        </span>
        <span className="report-card-framework">{summary.framework}</span>
        {summary.proposal && <span className="shared-badge">Proposal</span>}
        {summary.shared && <span className="shared-badge">Shared</span>}
      </div>
      <h2 className="report-card-need">
        <Link to="/reports/$id" params={{ id: summary.id }}>
          {summary.need}
        </Link>
      </h2>
      <div className="report-card-foot">
        <p className="hint">
          Updated {formatDate(summary.updatedAt)} · {versions}
        </p>
        {/* Present only while watch is on for the user. */}
        {summary.watched !== undefined && (
          <WatchSwitch id={summary.id} enabled={summary.watched} label="Watch" />
        )}
        <DeleteButton
          label="Delete"
          message="This permanently deletes the report with all its versions and its share link, which stops working. This cannot be undone."
          onConfirm={() => remove.mutate()}
          onOpen={remove.reset}
          pending={remove.isPending}
          error={remove.error}
        />
      </div>
    </li>
  );
}
