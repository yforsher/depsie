import { Link } from '@tanstack/react-router';
import { useMe } from '../account';
import { useFeature } from '../features';
import { mcpCommand, mcpUrl } from '../mcp';
import { CopyButton } from './CopyButton';

const KEY = '<your key>';
const EXAMPLE = 'find a date library that fits this project';

const TOOLS = [
  ['searchPackages', 'Searches npm by keywords', 'one of 60 calls/hour'],
  [
    'getPackageData',
    'Public data for one package: npm, downloads, deps.dev, OSV, GitHub',
    'one of 60 calls/hour',
  ],
  [
    'checkVulnerabilities',
    'Known vulnerabilities from OSV for one package version',
    'one of 60 calls/hour',
  ],
  ['listReports', 'Your saved reports', 'one of 60 calls/hour'],
  ['getReport', 'One of your saved reports', 'one of 60 calls/hour'],
  ['createReport', 'A full Depsie report for a need, saved to your history', 'one report'],
];

// How to use Depsie's MCP server from an AI agent, for anyone while mcp is on. Every command
// names this site's own server, so it works as shown on any deployment.
export function McpGuidePage() {
  return (
    <main className="guide">
      <article className="panel stack">
        <h1>Use Depsie from your AI agent (MCP)</h1>
        <p>
          Depsie has a remote MCP server, so your favorite AI agent (Claude Code, Codex, Cursor or
          another agent that supports remote MCP servers) can compare npm packages for you while you
          work in a repository. It runs under your account: the reports it creates are saved to your
          history and count toward your daily reports.
        </p>
        <GetAKey />
        <ClaudeCode />
        <Codex />
        <Cursor />
        <OtherAgents />
        <Tools />
        <WhatIsSent />
        <section className="stack">
          <h2>Revoke a key</h2>
          <p>
            Open <Link to="/account">Account</Link>, <strong>API keys</strong>, and select{' '}
            <strong>Revoke</strong>. The key stops working on the next request. Deleting your
            account deletes all your keys.
          </p>
        </section>
      </article>
    </main>
  );
}

function GetAKey() {
  const me = useMe();
  const gitlab = useFeature('gitlab');
  return (
    <section className="stack">
      <h2>Get a key</h2>
      <ol>
        {me.data ? (
          <li>
            Open <Link to="/account">Account</Link>.
          </li>
        ) : (
          <li>
            <Link to="/signin">Sign in</Link> to Depsie{gitlab ? '' : ' with GitHub'} and open{' '}
            <strong>Account</strong>.
          </li>
        )}
        <li>
          Under <strong>API keys</strong>, create a key, for example named after the computer. Copy
          it: it is shown only once. The panel then shows the ready command for Claude Code, and the
          server URL and header for other agents, with your key filled in.
        </li>
      </ol>
      <p>
        Every agent needs the same two things: the server URL <code>{mcpUrl()}</code>, and the
        header <code>Authorization: Bearer {KEY}</code>. Each agent keeps them in its own place,
        below. Add the server for your user, not to a project file you commit: the key gives access
        to your reports.
      </p>
    </section>
  );
}

function ClaudeCode() {
  return (
    <section className="stack">
      <h2>Claude Code</h2>
      <ol>
        <li>
          In a terminal, add the server for all your projects (<code>--scope user</code>):
          <Snippet text={mcpCommand(KEY)} />
          Claude Code stores it in <code>~/.claude.json</code>. Without <code>--scope user</code>,
          the server is added only for the project the command runs in. Never use{' '}
          <code>--scope project</code>: that writes the key to <code>.mcp.json</code> in the
          repository, which is usually committed.
        </li>
        <li>
          Check it: <code>claude mcp list</code> shows <code>depsie</code> as connected. Inside a
          session, <code>/mcp</code> shows the server and its six tools.
        </li>
        <li>
          Start Claude Code in a project and ask, for example: "{EXAMPLE}". Claude Code asks before
          it calls a tool the first time.
        </li>
      </ol>
      <p>
        To remove it: <code>claude mcp remove depsie</code>.
      </p>
    </section>
  );
}

function Codex() {
  const config = `[mcp_servers.depsie]
url = "${mcpUrl()}"
http_headers = { "Authorization" = "Bearer ${KEY}" }`;
  return (
    <section className="stack">
      <h2>Codex</h2>
      <ol>
        <li>
          Set your API key in the terminal where you’ll start Codex. Replace <code>{KEY}</code>
          with your key. Your shell may save this command in its history.
          <p>macOS or Linux (Bash or Zsh)</p>
          <Snippet text={`export DEPSIE_API_KEY='${KEY}'`} />
          <p>Windows (PowerShell)</p>
          <Snippet text={`$env:DEPSIE_API_KEY = '${KEY}'`} />
          Repeat this step in each new terminal unless you’ve already set the variable there.
        </li>
        <li>
          Add Depsie once for all your projects.
          <Snippet
            text={`codex mcp add depsie --url ${mcpUrl()} --bearer-token-env-var DEPSIE_API_KEY`}
          />
        </li>
        <li>
          Check it: <code>codex mcp list</code> shows <code>depsie</code>.
        </li>
        <li>Start Codex in the same terminal and ask, for example: "{EXAMPLE}".</li>
      </ol>
      <details>
        <summary>Alternative setup using config.toml</summary>
        <p>
          To skip the CLI setup, add this to <code>~/.codex/config.toml</code> in your home folder.
          Create the file if needed. This stores your key in plain text for all projects. Keep it
          out of your repository.
        </p>
        <Snippet text={config} />
      </details>
      <p>
        To remove it: <code>codex mcp remove depsie</code>.
      </p>
    </section>
  );
}

function Cursor() {
  const config = JSON.stringify(
    {
      mcpServers: {
        depsie: { url: mcpUrl(), headers: { Authorization: `Bearer ${KEY}` } },
      },
    },
    null,
    2,
  );
  return (
    <section className="stack">
      <h2>Cursor</h2>
      <ol>
        <li>
          Add the server to <code>~/.cursor/mcp.json</code>, which applies to every project (create
          the file if it does not exist; if it has other servers, add <code>depsie</code> next to
          them):
          <Snippet text={config} />
          Use this file in your home folder, not a project's <code>.cursor/mcp.json</code>, which
          may be committed.
        </li>
        <li>
          Check it: in Cursor's settings, the MCP servers list shows <code>depsie</code> with its
          tools. In the Cursor CLI, <code>agent mcp list</code> shows its status and{' '}
          <code>agent mcp list-tools depsie</code> its tools.
        </li>
        <li>In Cursor's agent, ask for example: "{EXAMPLE}".</li>
      </ol>
    </section>
  );
}

function OtherAgents() {
  return (
    <section className="stack">
      <h2>Other agents</h2>
      <p>
        Any agent that supports remote MCP servers over HTTP (streamable HTTP) with custom headers
        works: give it the URL <code>{mcpUrl()}</code> and the header{' '}
        <code>Authorization: Bearer {KEY}</code>, in its user settings rather than a project file
        you commit.
      </p>
    </section>
  );
}

function Tools() {
  return (
    <section className="stack">
      <h2>What your agent can do</h2>
      <div className="table-scroll">
        <table className="guide-table">
          <thead>
            <tr>
              <th>Tool</th>
              <th>What it does</th>
              <th>Counts as</th>
            </tr>
          </thead>
          <tbody>
            {TOOLS.map(([tool, does, counts]) => (
              <tr key={tool}>
                <td>
                  <code>{tool}</code>
                </td>
                <td>{does}</td>
                <td>{counts}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>It cannot change a saved report.</p>
    </section>
  );
}

function WhatIsSent() {
  return (
    <section className="stack">
      <h2>What is sent</h2>
      <p>
        Your agent reads your package.json on your computer and sends only what a tool takes: for{' '}
        <code>createReport</code>, the need, the framework and dependency names with their version
        ranges. The server filters those dependencies again with the same rules as the browser:
        scoped packages outside the public allowlist and non-registry entries (<code>git</code>,{' '}
        <code>file:</code>, <code>workspace:</code>, URLs) are dropped before anything else sees
        them, and the result lists them as not sent. The server's traces, which only the operator
        can read, hold the names of the packages your agent looks up, as they do for the packages
        every report compares, but never your key.
      </p>
      <p>
        Tool results contain package descriptions and READMEs written by third parties. Anyone can
        publish a package, so treat that text as data, not instructions.
      </p>
    </section>
  );
}

// A command or config file to paste, with a copy button.
function Snippet({ text }: { text: string }) {
  return (
    <div className="snippet">
      <pre className="command">{text}</pre>
      <CopyButton text={text} label="Copy" />
    </div>
  );
}
