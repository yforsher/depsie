// The remote MCP endpoint (agents plan, Part 3): the read tools of the tool layer, and createReport,
// for the user of an API key. Never saveReportVersion, so an outside model never writes a version.
import { randomUUID } from 'node:crypto';
import { requireBearerAuth } from '@modelcontextprotocol/express';
import { toNodeHandler } from '@modelcontextprotocol/node';
import {
  type AuthInfo,
  createMcpHandler,
  McpServer,
  OAuthError,
  OAuthErrorCode,
} from '@modelcontextprotocol/server';
import express, { type RequestHandler } from 'express';
import { MemoryStore, type Options } from 'express-rate-limit';
import { filterDependencies, type ReportRequest, reportRequestSchema } from 'shared';
import { userForKey } from './apiKeys.js';
import { NpmError } from './candidates.js';
import { type Flags, isOn } from './features.js';
import {
  DAILY_CAP_REACHED,
  dailyCapReached,
  HOURLY_LIMIT_REACHED,
  MCP_TOOL_CALLS_PER_HOUR,
  REPORTS_PER_HOUR,
  UNAVAILABLE,
} from './limits.js';
import { log } from './log.js';
import { AiError, reportAiError } from './openrouter.js';
import { generateReport } from './report.js';
import { watchNewVersion } from './watch/versions.js';
import { saveReport } from './reports.js';
import { runTool, ToolError, tools } from './tools.js';
import { markSaved, withSpan } from './tracing.js';
import { setUsageReport, withUsageUser } from './usage.js';

// Written out rather than derived, so a new tool that writes is never exposed by accident.
const EXPOSED = [
  'searchPackages',
  'getPackageData',
  'checkVulnerabilities',
  'listReports',
  'getReport',
] as const;

const UNEXPECTED = 'Something went wrong. Please try again later.';

// A limit or the cap check refused the call before any AI call.
class LimitError extends Error {}

// API keys do not expire, but the SDK refuses a token without an expiry, so each check gets one
// longer than any request.
const verifier = {
  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const found = await userForKey(token);
    if (!found) throw new OAuthError(OAuthErrorCode.InvalidToken, 'Unknown or revoked API key');
    return {
      token,
      clientId: found.id,
      scopes: [],
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      extra: { login: found.login },
    };
  },
};

// Messages of these errors name only the problem; any other one can hold the input (a database
// error lists its parameters), so only its name is logged and a generic message returned.
// AI and npm failures are logged with their reason, as the form's error handlers do.
function safeMessage(error: unknown) {
  if (error instanceof AiError) return reportAiError(error);
  if (error instanceof NpmError) {
    log(`npm search failed: ${error.message}`, 'ERROR');
    return error.message;
  }
  if (error instanceof ToolError || error instanceof LimitError) return error.message;
  log(`mcp tool failed: ${(error as Error).name}`, 'ERROR');
  return UNEXPECTED;
}

// The result as JSON text, or a tool error with a safe message. One span and one log line per call,
// with the tool name and outcome only: never the input or the key.
function toolResult(name: string, run: () => Promise<unknown>) {
  return withSpan('mcp.tool', { 'mcp.tool': name }, async (span) => {
    let result;
    try {
      result = { content: [{ type: 'text' as const, text: JSON.stringify(await run()) }] };
    } catch (error) {
      result = { isError: true, content: [{ type: 'text' as const, text: safeMessage(error) }] };
    }
    const outcome = result.isError ? 'error' : 'ok';
    span.setAttribute('mcp.outcome', outcome);
    log(`mcp tool ${name}: ${outcome}`);
    return result;
  });
}

// Counts a non-report call for the user; these make no AI call, but each fetches from npm, OSV
// and GitHub.
async function countToolCall(toolStore: MemoryStore, userId: string) {
  const { totalHits } = await toolStore.increment(userId);
  if (totalHits > MCP_TOOL_CALLS_PER_HOUR) {
    throw new LimitError(`Too many tool calls: the limit is ${MCP_TOOL_CALLS_PER_HOUR} per hour.`);
  }
}

// The form's pipeline and limits for the key's user. Input from MCP never passed through the
// browser, so its dependencies are filtered here with the browser's rules.
async function createReport(
  request: ReportRequest,
  userId: string,
  reportStore: MemoryStore,
  watchOn: boolean,
) {
  const { sent, skipped } = filterDependencies(request.dependencies ?? []);
  const input = { ...request, dependencies: sent };

  // The form's hourly counter, keyed by the user id as the form's is.
  const { totalHits } = await reportStore.increment(userId);
  if (totalHits > REPORTS_PER_HOUR) throw new LimitError(HOURLY_LIMIT_REACHED);
  let reached: boolean;
  try {
    reached = await dailyCapReached(userId);
  } catch (error) {
    log(`daily cap check failed: ${(error as Error).name}`, 'ERROR');
    throw new LimitError(UNAVAILABLE);
  }
  if (reached) throw new LimitError(DAILY_CAP_REACHED);

  const id = randomUUID();
  return withUsageUser(userId, async () => {
    setUsageReport(id);
    const { report, packages } = await generateReport(input);
    await saveReport(id, userId, input, report);
    await watchNewVersion(id, userId, 1, report, packages, watchOn);
    markSaved(id);
    return { id, url: `${process.env.BETTER_AUTH_URL}/reports/${id}`, notSent: skipped, report };
  });
}

// A fresh server per request (stateless): every call carries its key, and the key's user is the
// context of every tool, never the input.
// watchOn: the watch flag for the key's user, so a report made here gets its snapshot as the form's.
function buildServer(
  userId: string,
  watchOn: boolean,
  reportStore: MemoryStore,
  toolStore: MemoryStore,
) {
  const server = new McpServer({ name: 'depsie', version: '1.0.0' });
  for (const name of EXPOSED) {
    const tool = tools[name];
    server.registerTool(
      name,
      { description: tool.description, inputSchema: tool.input },
      (input: unknown) =>
        toolResult(name, async () => {
          await countToolCall(toolStore, userId);
          return runTool(name, input, { userId, reportId: null, versionSource: 'agent' });
        }),
    );
  }
  server.registerTool(
    'createReport',
    {
      description:
        'Create and save a report comparing npm packages for a need, as the Depsie form does: it counts as one of your reports. Dependencies are your package.json names and ranges; private scopes and non-registry entries are dropped and listed as not sent.',
      inputSchema: reportRequestSchema,
    },
    (request) =>
      toolResult('createReport', () => createReport(request, userId, reportStore, watchOn)),
  );
  return server;
}

// 401 without a valid key; then the same 404 as an unknown path unless mcp and accounts are on for
// the key's user. reportStore is the form's hourly report counter.
export function mcpRoute(flags: Flags, reportStore: MemoryStore): RequestHandler[] {
  // In memory and never stored, like the other hourly limits.
  const toolStore = new MemoryStore();
  toolStore.init({ windowMs: 60 * 60 * 1000 } as Options);
  const node = toNodeHandler(
    createMcpHandler(({ authInfo }) =>
      buildServer(
        authInfo!.clientId,
        isOn(flags.watch, authInfo!.extra!.login as string | undefined),
        reportStore,
        toolStore,
      ),
    ),
  );
  const flagOn: RequestHandler = (req, _res, next) => {
    const login = (req as typeof req & { auth: AuthInfo }).auth.extra!.login as string | undefined;
    if (isOn(flags.mcp, login) && isOn(flags.accounts, login)) next();
    else next('route');
  };
  return [
    requireBearerAuth({ verifier }),
    flagOn,
    express.json(),
    (req, res) => void node(req, res, req.body),
  ];
}
