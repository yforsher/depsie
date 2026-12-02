import { useQuery } from '@tanstack/react-query';
import { useMe } from './account';
import { fetchApiKeys } from './api';
import { useFeature, useSignIn } from './features';

// What the app says about MCP: invite a visitor to sign in, a signed-in user to set it up, or
// give a user with a key example requests. Having a key counts as using MCP.
export type McpStage = 'visitor' | 'setup' | 'using';

export const MCP_EXAMPLES = [
  'find a date library that fits this project',
  'show my last report',
  'does dayjs have known vulnerabilities?',
];

// This site's MCP server, for any agent that takes a remote server by URL.
export function mcpUrl() {
  return `${window.location.origin}/api/mcp`;
}

// The command that adds this site's MCP server to Claude Code, for every project (user scope; the
// default, local, is only the project the command runs in).
export function mcpCommand(key: string) {
  return `claude mcp add --transport http --scope user depsie ${mcpUrl()} --header "Authorization: Bearer ${key}"`;
}

// Null while mcp is off or anything is still loading, so nothing flashes.
export function useMcpStage(): McpStage | null {
  const mcp = useFeature('mcp');
  const signIn = useSignIn();
  const me = useMe();
  // Same query key as the API keys panel, so creating or revoking a key updates every place.
  const keys = useQuery({
    queryKey: ['api-keys'],
    queryFn: fetchApiKeys,
    enabled: mcp && !!me.data,
  });

  if (!mcp || me.data === undefined) return null;
  if (me.data === null) return signIn ? 'visitor' : null;
  if (!keys.data) return null;
  return keys.data.length ? 'using' : 'setup';
}
