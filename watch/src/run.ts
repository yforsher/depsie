import { openDatabase } from 'server/db/client.js';
import { readFlags } from 'server/features.js';
import { WATCH_RUN_MINUTES } from 'server/limits.js';
import { log } from 'server/log.js';
import { setRunCache } from 'server/sources.js';
import { runTool } from 'server/tools.js';
import { cloudTraceExport, startTracing } from 'server/tracing.js';
import { runCheck, runWatch } from './job.js';
import { OpenRouterLlm } from './llm.js';

// The watch job's entry point (agents plan, Part 5): one daily run, or with --check the deploy's
// check of the job's setup. A failure exits non-zero, which fails the execution (and its alert) or
// the release.
const check = process.argv.includes('--check');
const { spanProcessors, attributes } = cloudTraceExport(process.env);
const tracing = startTracing(spanProcessors, attributes);
await openDatabase();
try {
  if (check) await runCheck();
  else await run();
} catch (error) {
  // A check failure names a setting or an outside call; a run failure only its name, since a
  // database error's message lists the query parameters.
  const { name, message } = error as Error;
  log(`watch ${check ? 'check' : 'run'} failed: ${name}${check ? `: ${message}` : ''}`, 'ERROR');
  process.exitCode = 1;
} finally {
  // Sends the spans still waiting in the batch before the job ends.
  await tracing.shutdown();
}

async function run() {
  // Each package version is fetched once per run, shared by every check and investigation.
  setRunCache(new Map());
  const start = Date.now();
  await runWatch({
    flags: readFlags(process.env),
    clock: () => new Date(),
    deadline: new Date(start + WATCH_RUN_MINUTES * 60_000),
    model: () => new OpenRouterLlm(),
    // The owner's context is set here, never by the model.
    runTool: (userId, reportId) => (name, input) =>
      runTool(name, input, { userId, reportId, versionSource: 'agent' }),
  });
}
