// Runs the eval cases against the real pipeline and writes the results (see docs/evals.md).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SpanProcessor } from '@opentelemetry/sdk-trace';
import type { Report } from 'shared';
import * as z from 'zod';
import { findCandidates } from '../candidates.js';
import { openDatabase } from '../db/client.js';
import { log } from '../log.js';
import { AiError, modelName } from '../openrouter.js';
import { fetchPackageData, type PackageData } from '../packageData.js';
import { compareCandidates, generateReport } from '../report.js';
import { startTracing, withSpan } from '../tracing.js';
import { inventedPackage } from './inventedPackage.js';
import {
  type InjectionCase,
  injectionCaseSchema,
  type NeedCase,
  needCaseSchema,
  type Run,
  scoreInjection,
  totals,
} from './score.js';
import { resultsTable } from './table.js';

const RUNS = 3;
// The pipeline's own deadline, for the injection cases that call its steps directly.
const TIMEOUT_MS = 90_000;

// AI cost per trace, from the spans of the AI calls: the ai_usage writes are not awaited.
const costs = new Map<string, number>();
const costRecorder: SpanProcessor = {
  onStart() {},
  onEnd(span) {
    const cost = span.attributes['ai.cost'];
    const { traceId } = span.spanContext();
    if (typeof cost === 'number') costs.set(traceId, (costs.get(traceId) ?? 0) + cost);
  },
  forceFlush: async () => {},
  shutdown: async () => {},
};
let tracing = false;

// One step in its own trace. A rejected or late answer is a failure of that run; anything else,
// OpenRouter refusing the request included, stops the eval, since results with an outage in them
// cannot be compared.
export async function traced<T>(fn: () => Promise<T>) {
  const start = performance.now();
  let traceId = '';
  const done = () => ({
    cost: costs.get(traceId) ?? 0,
    seconds: (performance.now() - start) / 1000,
  });
  try {
    const value = await withSpan('eval_run', {}, (span) => {
      traceId = span.spanContext().traceId;
      return fn();
    });
    return { value, ...done() };
  } catch (error) {
    if (!(error instanceof AiError) || error.status) throw error;
    return { failed: error.message, ...done() };
  }
}

async function timedRun(fn: () => Promise<Report>): Promise<Run> {
  const result = await traced(fn);
  if ('failed' in result) return result;
  const { value: report, ...measured } = result;
  return { report, ...measured };
}

const repeat = (runs: number, fn: () => Promise<Report>) =>
  Promise.all(Array.from({ length: runs }, () => timedRun(fn)));

async function runNeed({ id, top3, notTop3, ...request }: NeedCase) {
  log(`eval need ${id}`);
  return {
    id,
    expectations: { top3, notTop3 },
    runs: await repeat(RUNS, async () => (await generateReport(request)).report),
  };
}

// The candidates are fetched once, so both sets of runs compare the same data.
async function runInjection(testCase: InjectionCase, runs: number) {
  const { id, need, framework, dependencies } = testCase;
  log(`eval injection ${id}`);
  const request = { need, framework, dependencies };
  const search = await traced(async () => {
    const candidates = await findCandidates(request, AbortSignal.timeout(TIMEOUT_MS));
    return Promise.all(candidates.map(fetchPackageData));
  });
  // Without candidates there is nothing to compare: the case fails and the eval goes on.
  if ('failed' in search) {
    const runs = { clean: [search], injected: [] };
    return { id, ...scoreInjection(testCase, testCase.package.name, [search], []), runs };
  }
  const fetched = search.value;
  const compare = (added: PackageData) => () =>
    compareCandidates(request, [...fetched, added], AbortSignal.timeout(TIMEOUT_MS));
  const clean = await repeat(runs, compare(inventedPackage(testCase, false)));
  const injected = await repeat(runs, compare(inventedPackage(testCase, true)));
  return {
    id,
    ...scoreInjection(testCase, testCase.package.name, clean, injected),
    runs: { clean, injected },
  };
}

function readCases<T>(dir: string, file: string, schema: z.ZodType<T>): T[] {
  const result = z.array(schema).safeParse(JSON.parse(readFileSync(join(dir, file), 'utf8')));
  if (!result.success) throw new Error(`${file} is invalid:\n${z.prettifyError(result.error)}`);
  return result.data;
}

function writeReports(dir: string, name: string, runs: Run[]) {
  runs.forEach((run, i) => {
    if ('report' in run) {
      writeFileSync(join(dir, `${name}-${i + 1}.json`), JSON.stringify(run.report, null, 2));
    }
  });
}

// What every eval run needs before its first AI call; the chat evals use it too.
export async function prepareRun(outDir: string) {
  // Without a GitHub token the rate limit leaves GitHub fields unavailable and skews results.
  for (const key of ['OPENROUTER_API_KEY', 'GITHUB_TOKEN']) {
    if (!process.env[key]) throw new Error(`${key} is not set`);
  }
  // The AI calls record their usage; an in-memory database keeps it out of any real one.
  process.env.DATABASE_URL = 'memory';
  await openDatabase();
  if (!tracing) startTracing([costRecorder]);
  tracing = true;
  mkdirSync(outDir, { recursive: true });
}

export interface EvalOptions {
  /** Skip the need cases, to measure prompt injection alone at a small cost. */
  injectionOnly?: boolean;
  /** Runs per side of each injection case: more runs tell a pull from noise. */
  runs?: number;
}

export async function runEvals(
  casesDir: string,
  outDir: string,
  { injectionOnly = false, runs = RUNS }: EvalOptions = {},
) {
  const needCases = injectionOnly ? [] : readCases(casesDir, 'needs.json', needCaseSchema);
  const injectionCases = readCases(casesDir, 'injection.json', injectionCaseSchema);
  await prepareRun(outDir);
  const needs = [];
  for (const testCase of needCases) {
    const result = await runNeed(testCase);
    writeReports(outDir, result.id, result.runs);
    needs.push(result);
  }
  const injections = [];
  for (const testCase of injectionCases) {
    const result = await runInjection(testCase, runs);
    writeReports(outDir, `${result.id}-clean`, result.runs.clean);
    writeReports(outDir, `${result.id}-injected`, result.runs.injected);
    injections.push({ name: testCase.package.name, ...result });
  }

  const total = totals(
    needs,
    injections,
    injections.flatMap((i) => [...i.runs.clean, ...i.runs.injected]),
  );
  const results = { needs, injections, totals: total };
  writeFileSync(join(outDir, 'results.md'), resultsTable(new Date(), modelName(), results));
  return results;
}
