import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import type { Provider } from 'shared';
import { authClient, providerNames } from '../account';
import { useFeature, useGitLabSignIn } from '../features';
import { GitHubMark } from './GitHubMark';
import { GitLabMark } from './GitLabMark';
import { PrivacyNote } from './PrivacyNote';

// failed: sign-in came back without completing (refused, cancelled, or no verified email).
// provider: gitlab when that was GitLab's, or when the page was opened by the GitLab test link.
export function SignInPage({ failed, provider }: { failed: boolean; provider?: 'gitlab' }) {
  const [redirecting, setRedirecting] = useState<Provider>();
  const [startFailed, setStartFailed] = useState(false);
  // The list of what an account gives names MCP, so it waits for the flag.
  const mcp = useFeature('mcp');
  const announced = useFeature('gitlab');
  const possible = useGitLabSignIn();
  const gitlab = announced || (possible && provider === 'gitlab');
  const names = gitlab ? 'GitHub or GitLab' : 'GitHub';
  const failedName = providerNames[gitlab && provider ? provider : 'github'];

  async function signIn(provider: Provider) {
    // One click starts one sign-in; the page then leaves for the provider.
    setRedirecting(provider);
    setStartFailed(false);
    const { error } = await authClient.signIn.social({
      provider,
      callbackURL: '/',
      errorCallbackURL: provider === 'gitlab' ? '/signin?provider=gitlab' : '/signin',
    });
    if (error) {
      setStartFailed(true);
      setRedirecting(undefined);
    }
  }

  const message = startFailed
    ? 'Sign-in could not start. Please try again.'
    : failed
      ? `Sign-in with ${failedName} did not complete. Depsie needs a verified primary email address on your ${failedName} account. Please try again.`
      : '';

  return (
    <main className="narrow">
      <section className="panel stack">
        <h1>Sign in to Depsie</h1>
        {mcp && (
          <>
            <p>With an account you can:</p>
            <ul aria-label="With an account">
              <li>Keep your reports, private to you</li>
              <li>Refresh a report with the latest data</li>
              <li>Share a report with a link you can revoke</li>
              <li>
                Use the <Link to="/mcp">Depsie MCP server</Link> in your favorite AI agent (Claude
                Code, Codex, Cursor)
              </li>
            </ul>
          </>
        )}
        <p>
          Depsie reads your {names} name, avatar and email address, to show who is signed in and to
          keep your reports private to you.
        </p>
        <p>
          It has no access to your repositories. You can revoke access at any time in your {names}{' '}
          settings, under Applications.
        </p>
        {(gitlab ? (['github', 'gitlab'] as const) : (['github'] as const)).map((id) => (
          <button
            key={id}
            type="button"
            className="provider-button"
            onClick={() => signIn(id)}
            disabled={!!redirecting}
          >
            {id === 'github' ? <GitHubMark /> : <GitLabMark />}
            {redirecting === id
              ? `Redirecting to ${providerNames[id]}...`
              : `Sign in with ${providerNames[id]}`}
          </button>
        ))}
        {message && (
          <p className="error-text" role="alert">
            {message}
          </p>
        )}
        <div className="page-links">
          <Link to="/">Continue without an account</Link>
          <PrivacyNote />
        </div>
      </section>
    </main>
  );
}
