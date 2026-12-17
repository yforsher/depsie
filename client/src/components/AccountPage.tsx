import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import type { Me } from 'shared';
import { authClient, providerNames } from '../account';
import { useFeature } from '../features';
import { ApiKeysPanel } from './ApiKeysPanel';
import { ConfirmDialog } from './ConfirmDialog';

// Better Auth asks for a recent sign-in before deleting an account.
const SESSION_EXPIRED = 'SESSION_EXPIRED';

export function AccountPage({ me }: { me: Me }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const mcp = useFeature('mcp');
  const names = me.providers.map((provider) => providerNames[provider]);

  async function deleteAccount() {
    setPending(true);
    const { error } = await authClient.deleteUser();
    if (error) {
      setPending(false);
      setError(
        error.code === SESSION_EXPIRED
          ? 'For your safety, sign out and sign in again, then delete your account.'
          : 'Your account could not be deleted. Please try again.',
      );
      return;
    }
    await queryClient.invalidateQueries();
    await navigate({ to: '/' });
  }

  return (
    <main className="account-page">
      <div className="account-side">
        <section className="panel stack">
          <h1>Account</h1>
          <div className="profile">
            {me.image && <img className="profile-avatar" src={me.image} alt={me.name} />}
            <div>
              <p className="profile-name">{me.name}</p>
              <p className="hint">@{me.login}</p>
              <p className="hint">{me.email}</p>
            </div>
          </div>
          <p className="hint">
            Signed in with {names.join(' or ')}. Depsie keeps your name, login, avatar and email,
            and no {names.join(' or ')} token.
          </p>
        </section>
        <section className="panel stack" aria-labelledby="delete-title">
          <h2 id="delete-title">Delete account</h2>
          <p>Removes your account and everything stored with it.</p>
          <ConfirmDialog
            trigger="Delete account"
            title="Delete your account?"
            confirmLabel="Delete my account"
            // GitHub and GitLab logins are case-insensitive.
            confirmDisabled={pending || typed.toLowerCase() !== me.login.toLowerCase()}
            onOpen={() => {
              setTyped('');
              setError('');
            }}
            onConfirm={deleteAccount}
          >
            <p>
              This permanently deletes your Depsie account and everything stored with it: your saved
              reports with all their versions and share links, and your API keys. Shared links stop
              working. This cannot be undone.
            </p>
            <p className="hint">
              Your {names.join(' and ')} {names.length > 1 ? 'accounts are' : 'account is'} not
              affected.
            </p>
            <label className="stack confirm-field">
              <span>
                To confirm, type your {names[0]} login <strong>{me.login}</strong>
              </span>
              <input
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
          </ConfirmDialog>
        </section>
      </div>
      {mcp && <ApiKeysPanel />}
    </main>
  );
}
