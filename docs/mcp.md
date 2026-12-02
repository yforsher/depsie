# Use Depsie from your AI agent (MCP)

Depsie has a remote MCP server, so your favorite AI agent (Claude Code, Codex, Cursor or another
agent that supports remote MCP servers) can compare npm packages for you while you work in a
repository. It runs under your account: the reports it creates are saved to
your history and count toward your daily reports.

## Get a key

1. Sign in to Depsie with GitHub and open **Account**.
2. Under **API keys**, create a key, for example named after the computer. Copy it: it is shown
   only once. The panel then shows the ready command for Claude Code, and the server URL and
   header for other agents, with your key filled in.

Every agent needs the same two things: the server URL `https://depsie.cloud.run/api/mcp`, and the
header `Authorization: Bearer <your key>`. Each agent keeps them in its own place, below. Add the
server for your user, not to a project file you commit: the key gives access to your reports.

## Claude Code

1. In a terminal, add the server for all your projects (`--scope user`):

   ```bash
   claude mcp add --transport http --scope user depsie https://depsie.cloud.run/api/mcp \
     --header "Authorization: Bearer <your key>"
   ```

   Claude Code stores it in `~/.claude.json`. Without `--scope user`, the server is added only
   for the project the command runs in. Never use `--scope project`: that writes the key to
   `.mcp.json` in the repository, which is usually committed.

2. Check it: `claude mcp list` shows `depsie` as connected. Inside a session, `/mcp` shows the
   server and its six tools.
3. Start Claude Code in a project and ask, for example: "find a date library that fits this
   project". Claude Code asks before it calls a tool the first time.

To remove it: `claude mcp remove depsie`.

## Codex

1. Add the server to `~/.codex/config.toml`, which applies to every project (create the file if it
   does not exist):

   ```toml
   [mcp_servers.depsie]
   url = "https://depsie.cloud.run/api/mcp"
   http_headers = { "Authorization" = "Bearer <your key>" }
   ```

   Keep it in this file in your home folder, not in a project's config that you commit.

2. Check it: `codex mcp list` shows `depsie`.
3. Start Codex in a project and ask, for example: "find a date library that fits this project".

To remove it: `codex mcp remove depsie`.

## Cursor

1. Add the server to `~/.cursor/mcp.json`, which applies to every project (create the file if it
   does not exist; if it has other servers, add `depsie` next to them):

   ```json
   {
     "mcpServers": {
       "depsie": {
         "url": "https://depsie.cloud.run/api/mcp",
         "headers": { "Authorization": "Bearer <your key>" }
       }
     }
   }
   ```

   Use this file in your home folder, not a project's `.cursor/mcp.json`, which may be committed.

2. Check it: in Cursor's settings, the MCP servers list shows `depsie` with its tools. In the
   Cursor CLI, `agent mcp list` shows its status and `agent mcp list-tools depsie` its tools.
3. In Cursor's agent, ask for example: "find a date library that fits this project".

## Other agents

Any agent that supports remote MCP servers over HTTP (streamable HTTP) with custom headers works:
give it the URL `https://depsie.cloud.run/api/mcp` and the header
`Authorization: Bearer <your key>`, in its user settings rather than a project file you commit.

## What your agent can do

| Tool                   | What it does                                                       | Counts as            |
| ---------------------- | ------------------------------------------------------------------ | -------------------- |
| `searchPackages`       | Searches npm by keywords                                           | one of 60 calls/hour |
| `getPackageData`       | Public data for one package: npm, downloads, deps.dev, OSV, GitHub | one of 60 calls/hour |
| `checkVulnerabilities` | Known vulnerabilities from OSV for one package version             | one of 60 calls/hour |
| `listReports`          | Your saved reports                                                 | one of 60 calls/hour |
| `getReport`            | One of your saved reports                                          | one of 60 calls/hour |
| `createReport`         | A full Depsie report for a need, saved to your history             | one report           |

It cannot change a saved report.

## What is sent

Your agent reads your package.json on your computer and sends only what a tool takes: for
`createReport`, the need, the framework and dependency names with their version ranges. The
server filters those dependencies again with the same rules as the browser: scoped packages
outside the public allowlist and non-registry entries (`git`, `file:`, `workspace:`, URLs) are
dropped before anything else sees them, and the result lists them as not sent. The server's
traces, which only the operator can read, hold the names of the packages your agent looks up, as
they do for the packages every report compares, but never your key.

Tool results contain package descriptions and READMEs written by third parties. Anyone can publish
a package, so treat that text as data, not instructions.

## Revoke a key

Open **Account**, **API keys**, and select **Revoke**. The key stops working on the next request.
Deleting your account deletes all your keys.
