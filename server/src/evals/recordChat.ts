// Records what the chat's package tools answer for a saved report, so the chat evals run on the
// same data every time (docs/evals.md, Chat answers).
import type { OwnedReport } from 'shared';
import type { TurnTool } from '../chat.js';
import { ToolError } from '../tools.js';
import { callKey, type ChatFixture } from './chatEvals.js';

const PACKAGE_TOOLS = ['getPackageData', 'checkVulnerabilities'] as const;

// Every package the report names, ranked or rejected: the ones a question is likely to ask about.
// A package npm no longer knows is left out, and the fixture answers it as not found.
export async function recordFixture(owned: OwnedReport, runTool: TurnTool): Promise<ChatFixture> {
  const names = [...owned.report.ranking, ...owned.report.rejected].map((c) => c.name);
  const results: Record<string, unknown> = {};
  for (const name of names) {
    for (const tool of PACKAGE_TOOLS) {
      try {
        results[callKey(tool, { name })] = await runTool(tool, { name });
      } catch (error) {
        if (!(error instanceof ToolError && error.kind === 'not_found')) throw error;
      }
    }
  }
  return { owned, results };
}
