import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { ApiKey, CreatedApiKey } from 'shared';
import { createApiKey, fetchApiKeys, revokeApiKey } from '../api';
import { MCP_EXAMPLES, mcpCommand, mcpUrl } from '../mcp';
import { formatDate } from '../reportFormat';

const GUIDE = 'https://github.com/yforsher/depsie/blob/master/docs/mcp.md';

// Keys for the MCP endpoint (Claude Code and other agents). A new key is shown once, here.
export function ApiKeysPanel() {
  const queryClient = useQueryClient();
  const keys = useQuery({ queryKey: ['api-keys'], queryFn: fetchApiKeys });
  const [name, setName] = useState('');
  const [created, setCreated] = useState<CreatedApiKey>();
  const create = useMutation({
    mutationFn: createApiKey,
    onSuccess: (key) => {
      setCreated(key);
      setName('');
      void queryClient.invalidateQueries({ queryKey: ['api-keys'] });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    create.mutate(name);
  }

  return (
    <section className="panel stack" aria-labelledby="keys-title">
      <h2 id="keys-title">API keys</h2>
      <p>
        A key lets an agent such as Claude Code use Depsie for you through MCP: search packages,
        read your reports and create new ones, within your limits. See the{' '}
        <a href={GUIDE} target="_blank" rel="noopener noreferrer">
          setup guide
        </a>
        .
      </p>
      {keys.data?.length === 0 && !created && <SetupSteps />}
      {created && <NewKey created={created} />}
      {keys.data && keys.data.length > 0 && !created && <AnotherComputer />}
      {keys.data && keys.data.length > 0 && (
        <ul className="key-list">
          {keys.data.map((key) => (
            <KeyRow key={key.id} apiKey={key} />
          ))}
        </ul>
      )}
      {keys.error && <p className="error-text">{keys.error.message}</p>}
      <form className="key-form" onSubmit={submit}>
        <input
          aria-label="Key name"
          placeholder="Key name, for example laptop"
          maxLength={50}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" disabled={!name.trim() || create.isPending}>
          Create key
        </button>
      </form>
      {create.error && (
        <p className="error-text" role="alert">
          {create.error.message}
        </p>
      )}
    </section>
  );
}

function SetupSteps() {
  return (
    <ol aria-label="Setup steps">
      <li>Create a key below, named for example after this computer.</li>
      <li>Add Depsie to your favorite AI agent with the command or settings shown then.</li>
      <li>In your AI agent, ask for example: "{MCP_EXAMPLES[0]}".</li>
    </ol>
  );
}

// A user with a key uses MCP already: how to connect another computer, and what to ask.
function AnotherComputer() {
  return (
    <div className="stack">
      <p>To connect another computer or agent, create a key for it. For Claude Code, run:</p>
      <code className="command">{mcpCommand('<your key>')}</code>
      <p>
        For Codex, Cursor or another AI agent, the server URL is <code>{mcpUrl()}</code>, with the
        header <code>Authorization: Bearer &lt;your key&gt;</code>.
      </p>
      <p>In your AI agent, ask for example:</p>
      <ul>
        {MCP_EXAMPLES.map((example) => (
          <li key={example}>"{example}"</li>
        ))}
      </ul>
    </div>
  );
}

function NewKey({ created }: { created: CreatedApiKey }) {
  const command = mcpCommand(created.key);

  return (
    <div className="stack">
      <div className="share-link">
        <input
          aria-label={`New key ${created.name}`}
          value={created.key}
          readOnly
          onFocus={(e) => e.target.select()}
        />
        <CopyButton text={created.key} label="Copy key" />
      </div>
      <p className="hint">Copy it now and keep it secret. It will not be shown again.</p>
      <p>Run this in a terminal to add Depsie to Claude Code with this key:</p>
      <div className="share-link">
        <code className="command">{command}</code>
        <CopyButton text={command} label="Copy command" />
      </div>
      <p>For Codex, Cursor or another AI agent, add a remote MCP server with:</p>
      <ul>
        <li>
          URL: <code>{mcpUrl()}</code>
        </li>
        <li>
          Header: <code>Authorization: Bearer {created.key}</code>
        </li>
      </ul>
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(text);
    setCopied(true);
  }

  return (
    <button type="button" onClick={copy}>
      {copied ? 'Copied' : label}
    </button>
  );
}

// Revoking cannot be undone, so the first click only asks.
function KeyRow({ apiKey }: { apiKey: ApiKey }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const revoke = useMutation({
    mutationFn: () => revokeApiKey(apiKey.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['api-keys'] }),
  });

  return (
    <li className="key-row">
      <span>{apiKey.name}</span>
      <span className="hint">{formatDate(apiKey.createdAt)}</span>
      {confirming ? (
        <span className="page-links">
          <button
            type="button"
            className="danger-button"
            disabled={revoke.isPending}
            onClick={() => revoke.mutate()}
          >
            Revoke permanently
          </button>
          <button type="button" className="link-button" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </span>
      ) : (
        <button type="button" className="danger-outline-button" onClick={() => setConfirming(true)}>
          Revoke
        </button>
      )}
      {revoke.error && <span className="error-text">{revoke.error.message}</span>}
    </li>
  );
}
