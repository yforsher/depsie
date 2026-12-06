import { useQuery } from '@tanstack/react-query';
import { fetchUsage } from '../api';
import { useFeature } from '../features';
import { formatDate } from '../reportFormat';
import { Loader } from './Loader';

// The signed-in user's reports per UTC day, newest first, and today's reports (and, while chat is
// on, chat turns) against their caps.
// No cost: the user does not pay for the AI calls.
export function UsagePage() {
  const usage = useQuery({ queryKey: ['usage'], queryFn: fetchUsage });
  const chat = useFeature('chat');

  if (usage.isPending) return <Loader label="Loading usage" />;
  return (
    <main className="narrow">
      <section className="panel stack" aria-labelledby="usage-title">
        <h2 id="usage-title">Your usage</h2>
        {usage.error && <p className="errors">{usage.error.message}</p>}
        {usage.data && (
          <>
            <p>
              Today: {usage.data.todayReports} of {usage.data.dailyCap} reports
            </p>
            {chat && (
              <p>
                Today: {usage.data.todayChatTurns} of {usage.data.chatDailyCap} chat turns
              </p>
            )}
            <p className="hint">The daily limit resets at midnight UTC. Last 30 days below.</p>
            {usage.data.days.length === 0 ? (
              <p className="hint">You have no usage yet.</p>
            ) : (
              <table className="usage-table">
                <thead>
                  <tr>
                    <th scope="col">Day</th>
                    <th scope="col">Reports</th>
                    <th scope="col">Tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.data.days.map((day) => (
                    <tr key={day.day}>
                      <td>{formatDate(day.day)}</td>
                      <td>{day.reports}</td>
                      <td>{day.tokens.toLocaleString('en-US')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </section>
    </main>
  );
}
