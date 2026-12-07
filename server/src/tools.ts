import type { ReportVersion } from 'shared';
import * as z from 'zod';
import { MAX_CANDIDATES, resolveLatest, resolveVersion, searchPackages } from './candidates.js';
import { fetchPackageData, fetchVulnerabilityGroup } from './packageData.js';
import { compareCandidates, REPORT_TIMEOUT_MS } from './report.js';
import { watchNewVersion } from './watch/versions.js';
import { appendVersion, findOwnedInputs, findOwnedReport, listReports } from './reports.js';

// Set by the server for each call (the session's or API key's user, the report a chat is about);
// never taken from a tool's input, so the model cannot choose whose data a tool reads or writes.
export interface ToolContext {
  userId: string;
  reportId: string | null;
  versionSource: Extract<ReportVersion['source'], 'chat' | 'agent' | 'watch'>;
  // Whether the watch flag is on for the user, so a saved version gets its watch snapshot; unset
  // is off.
  watch?: boolean;
}

// `input`: the call did not match the schema or named no tool. `not_found`: an unknown package,
// or a report the context's user cannot see (missing and not owned read the same).
export class ToolError extends Error {
  constructor(
    readonly kind: 'input' | 'not_found',
    message: string,
  ) {
    super(message);
    this.name = 'ToolError';
  }
}

export interface Tool<Input extends z.ZodType, Result> {
  name: string;
  description: string;
  input: Input;
  run(input: z.infer<Input>, context: ToolContext): Promise<Result>;
}

function tool<Input extends z.ZodType, Result>(definition: Tool<Input, Result>) {
  return definition;
}

// The same message for a missing, expired or other user's report, so none can be told apart.
const REPORT_NOT_FOUND = 'Report not found';

// npm's name rules (uppercase is still allowed, for old packages such as JSONStream). The name
// goes into registry URLs, so a path, query or fragment in it would fetch another package or
// version than the one named.
const packageName = z
  .string()
  .max(214)
  .regex(
    /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-zA-Z0-9-~][a-zA-Z0-9-._~]*$/,
    'Not an npm package name',
  );
const packageInput = z.strictObject({
  name: packageName,
  version: z.string().min(1).max(256).optional(),
});

// Checked with the registry, even when given: OSV matches nothing for a version that does not
// exist or a range, which would read as "no known vulnerabilities".
async function versionOf(name: string, version = 'latest'): Promise<string> {
  const found = await resolveVersion(name, version);
  if (!found) {
    const asked = version === 'latest' ? name : `${name}@${version}`;
    throw new ToolError('not_found', `Package not found on npm: ${asked}`);
  }
  return found.version;
}

export const tools = {
  searchPackages: tool({
    name: 'searchPackages',
    description:
      'Search npm by keywords. Returns package names, leaving out packages under 1,000 weekly downloads.',
    input: z.strictObject({ keywords: z.string().min(1).max(200) }),
    run: async ({ keywords }) => ({ packages: await searchPackages(keywords) }),
  }),
  getPackageData: tool({
    name: 'getPackageData',
    description:
      'Fetch public data for one npm package version (latest when no version is given), grouped by source, each with its fetch date or the reason it is unavailable.',
    input: packageInput,
    run: async ({ name, version }) =>
      fetchPackageData({ name, version: await versionOf(name, version) }),
  }),
  checkVulnerabilities: tool({
    name: 'checkVulnerabilities',
    description:
      'Known vulnerabilities from OSV for one npm package version (latest when no version is given), with the fetch date.',
    input: packageInput,
    run: async ({ name, version }) => fetchVulnerabilityGroup(name, await versionOf(name, version)),
  }),
  listReports: tool({
    name: 'listReports',
    description:
      'List your saved reports, most recently updated first: id, need, framework, latest version time, version count and whether it is shared.',
    input: z.strictObject({}),
    run: (_input, { userId }) => listReports(userId),
  }),
  getReport: tool({
    name: 'getReport',
    description:
      'Read one of your saved reports by id: the latest version, or the version given, with the list of versions.',
    input: z.strictObject({
      reportId: z.uuid(),
      // Versions are a Postgres integer: a larger number cannot exist and would fail the query.
      version: z.int().positive().max(2_147_483_647).optional(),
    }),
    run: async ({ reportId, version }, { userId }) => {
      const report = await findOwnedReport(reportId, userId, version);
      if (!report) throw new ToolError('not_found', REPORT_NOT_FOUND);
      return report;
    },
  }),
  saveReportVersion: tool({
    name: 'saveReportVersion',
    description: `Save a new version of the current report comparing exactly these packages (1 to ${MAX_CANDIDATES}). The server fetches fresh data for each and writes the comparison; it takes no report text.`,
    input: z.strictObject({
      packages: z
        .array(packageName)
        .min(1)
        .max(MAX_CANDIDATES)
        .refine((names) => new Set(names).size === names.length, 'Package names must be distinct'),
    }),
    run: async ({ packages }, { userId, reportId, versionSource, watch }) => {
      // Ownership first, so a call for someone else's report makes no outside call.
      const inputs = reportId ? await findOwnedInputs(reportId, userId) : undefined;
      if (!reportId || !inputs) throw new ToolError('not_found', REPORT_NOT_FOUND);

      // Every name is resolved before any AI call, so an unknown one costs nothing.
      const latest = await Promise.all(packages.map(resolveLatest));
      const unknown = packages.filter((_, i) => !latest[i]);
      if (unknown.length > 0) {
        throw new ToolError('not_found', `Packages not found on npm: ${unknown.join(', ')}`);
      }

      const data = await Promise.all(
        latest.map((pkg) => fetchPackageData({ name: pkg!.name, version: pkg!.version })),
      );
      const report = await compareCandidates(inputs, data, AbortSignal.timeout(REPORT_TIMEOUT_MS));
      const version = await appendVersion(reportId, userId, report, versionSource);
      await watchNewVersion(reportId, userId, version, report, data, watch === true);
      return (await findOwnedReport(reportId, userId))!;
    },
  }),
};

export type ToolName = keyof typeof tools;

// The one entry point for callers: validates the input before the tool does any work.
export async function runTool(
  name: string,
  input: unknown,
  context: ToolContext,
): Promise<unknown> {
  if (!Object.hasOwn(tools, name)) throw new ToolError('input', `Unknown tool: ${name}`);
  const tool = tools[name as ToolName] as Tool<z.ZodType, unknown>;
  const parsed = tool.input.safeParse(input);
  if (!parsed.success) throw new ToolError('input', z.prettifyError(parsed.error));
  return tool.run(parsed.data, context);
}
