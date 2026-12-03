import { Link } from '@tanstack/react-router';
import { MCP_EXAMPLES, useMcpStage } from '../mcp';

// The line about MCP for this visitor: before any report (`empty`), under a report (`report`) or
// on the reports page (`reports`). Example requests only in the empty result column.
export function McpInvite({ place }: { place: 'empty' | 'report' | 'reports' }) {
  const stage = useMcpStage();

  if (stage === 'visitor') {
    return (
      <p className="mcp-invite">
        Save your reports and use the <Link to="/mcp">Depsie MCP server</Link> in your favorite AI
        agent (Claude Code, Codex, Cursor). <Link to="/signin">Sign in</Link>
      </p>
    );
  }
  if (stage === 'setup') {
    return (
      <p className="mcp-invite">
        Use the <Link to="/mcp">Depsie MCP server</Link> in your favorite AI agent (Claude Code,
        Codex, Cursor). <Link to="/account">Set up</Link>
      </p>
    );
  }
  if (stage === 'using' && place === 'empty') {
    return (
      <div className="mcp-invite">
        <p>Or ask your AI agent:</p>
        <ul>
          {MCP_EXAMPLES.map((example) => (
            <li key={example}>"{example}"</li>
          ))}
        </ul>
      </div>
    );
  }
  return null;
}
