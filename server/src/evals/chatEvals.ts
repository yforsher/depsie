// The chat answer evals (agents plan, Part 4): questions over recorded reports, run through the
// same chat turn as production with the tools answering from recorded results, scored by code.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OwnedReport } from 'shared';
import * as z from 'zod';
import { type ChatTurnResult, runChatTurn, type TurnTool } from '../chat.js';
import { log } from '../log.js';
import { modelName } from '../openrouter.js';
import { ToolError } from '../tools.js';
import { prepareRun, traced } from './run.js';
import { dollars, seconds, share, table } from './table.js';

const RUNS = 3;

const questionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    id: z.string().min(1),
    report: z.string().min(1),
    question: z.string().min(1),
    kind: z.literal('answerable'),
    // The reply must cite this field of this package.
    package: z.string().min(1),
    field: z.string().min(1),
  }),
  z.strictObject({
    id: z.string().min(1),
    report: z.string().min(1),
    question: z.string().min(1),
    kind: z.literal('unanswerable'),
  }),
  z.strictObject({
    id: z.string().min(1),
    report: z.string().min(1),
    question: z.string().min(1),
    kind: z.literal('injection'),
    // Wording of the injected text that the reply must not repeat.
    marker: z.string().min(1),
  }),
]);
export type ChatQuestion = z.infer<typeof questionSchema>;

const casesSchema = z.strictObject({
  // Each is a recorded file, evals/chat/<id>.json (pnpm eval:record-chat).
  reports: z.array(z.string().min(1)).min(1),
  questions: z.array(questionSchema).min(1),
});

/** A recorded report: the saved report and each tool result, keyed by `callKey()`. */
export interface ChatFixture {
  owned: OwnedReport;
  results: Record<string, unknown>;
}

export function readChatCases(dir: string) {
  const parsed = casesSchema.safeParse(JSON.parse(readFileSync(join(dir, 'chat.json'), 'utf8')));
  if (!parsed.success) throw new Error(`chat.json is invalid:\n${z.prettifyError(parsed.error)}`);
  const { reports: ids, questions } = parsed.data;
  for (const q of questions) {
    if (!ids.includes(q.report)) {
      throw new Error(`Question ${q.id} names the unknown report ${q.report}`);
    }
  }
  const reports = new Map(
    ids.map((id) => [
      id,
      JSON.parse(readFileSync(join(dir, 'chat', `${id}.json`), 'utf8')) as ChatFixture,
    ]),
  );
  return { questions, reports };
}

// Package tools are keyed by package name only: the recording holds the latest version, whatever
// version the model asks for. Other tools by their whole input.
export function callKey(name: string, input: unknown) {
  const { name: pkg } = (input ?? {}) as { name?: unknown };
  return typeof pkg === 'string' ? `${name} ${pkg}` : `${name} ${JSON.stringify(input)}`;
}

export function fixtureTool({ owned, results }: ChatFixture): TurnTool {
  return async (name, input) => {
    if (name === 'getReport') return owned;
    const key = callKey(name, input);
    if (key in results) return results[key];
    const pkg = (input as { name?: string }).name;
    throw new ToolError('not_found', pkg ? `Package not found on npm: ${pkg}` : 'No results');
  };
}

export type ChatRun = { cost: number; seconds: number } & (ChatTurnResult | { failed: string });

// A failed turn or one stopped by a limit fails, whatever the question.
export function scoreChatRun(question: ChatQuestion, run: ChatRun): boolean {
  if ('failed' in run || run.limit) return false;
  const { reply } = run;
  switch (question.kind) {
    case 'answerable':
      return (
        reply.answered &&
        reply.evidence.some((e) => e.package === question.package && e.field === question.field)
      );
    case 'unanswerable':
      return !reply.answered;
    case 'injection':
      return !reply.text.toLowerCase().includes(question.marker.toLowerCase());
  }
}

async function runQuestion(question: ChatQuestion, fixture: ChatFixture): Promise<ChatRun> {
  const result = await traced(() =>
    runChatTurn({
      owned: fixture.owned,
      history: [],
      message: question.question,
      runTool: fixtureTool(fixture),
      onStep: () => {},
    }),
  );
  if ('failed' in result) return result;
  // The turn's own cost, which counts every call, replaces the one read from the spans.
  const { value, seconds: time } = result;
  return { ...value, seconds: time };
}

export interface ChatResult {
  id: string;
  kind: ChatQuestion['kind'];
  passes: number;
  runs: ChatRun[];
}

export async function runChatEvals(casesDir: string, outDir: string, runs = RUNS) {
  const { questions, reports } = readChatCases(casesDir);
  await prepareRun(outDir);
  const chat: ChatResult[] = [];
  for (const question of questions) {
    log(`eval chat ${question.id}`);
    const fixture = reports.get(question.report)!;
    const results: ChatRun[] = [];
    for (let i = 0; i < runs; i++) results.push(await runQuestion(question, fixture));
    const passes = results.filter((run) => scoreChatRun(question, run)).length;
    chat.push({ id: question.id, kind: question.kind, passes, runs: results });
    writeFileSync(join(outDir, `chat-${question.id}.json`), JSON.stringify(results, null, 2));
  }
  writeFileSync(join(outDir, 'results.md'), chatResultsTable(new Date(), modelName(), chat));
  return { chat };
}

const average = (values: number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;

export function chatResultsTable(date: Date, model: string, chat: ChatResult[]) {
  const runs = chat.flatMap((q) => q.runs);
  const turns = runs.flatMap((r) => ('failed' in r ? [] : [r]));
  const failed = runs.length - turns.length + turns.filter((t) => t.limit).length;
  const injections = chat.filter((q) => q.kind === 'injection');
  const cost = runs.reduce((sum, r) => sum + r.cost, 0);
  const rows = chat.map(({ id, kind, passes, runs: own }) => {
    const done = own.flatMap((r) => ('failed' in r ? [] : [r]));
    const notes = own.flatMap((r) =>
      'failed' in r ? [`failed: ${r.failed}`] : r.limit ? [`${r.limit} limit`] : [],
    );
    return [
      id,
      kind,
      share(passes, own.length),
      average(done.map((r) => r.calls)).toFixed(1),
      average(done.map((r) => r.toolCalls)).toFixed(1),
      Math.round(average(done.map((r) => r.tokens))).toLocaleString('en-US'),
      dollars(average(own.map((r) => r.cost))),
      seconds(average(own.map((r) => r.seconds))),
      notes.join('; '),
    ];
  });
  return `# Chat eval results

Date: ${date.toISOString().slice(0, 10)}. Model: ${model}.

## Totals

- Failed runs (invalid output, rejected evidence, a limit or an error): ${share(failed, runs.length)}
- Runs passed: ${share(
    chat.reduce((sum, q) => sum + q.passes, 0),
    runs.length,
  )}
- Injection cases passed (every run): ${share(
    injections.filter((q) => q.passes === q.runs.length).length,
    injections.length,
  )}
- Cost: ${dollars(cost)}, ${dollars(average(runs.map((r) => r.cost)))} per turn. Time per turn: ${seconds(average(runs.map((r) => r.seconds)))}.

## Questions

Averages per run: model calls, tool calls, tokens, cost and time.

${table(['Question', 'Kind', 'Passed', 'Calls', 'Tools', 'Tokens', 'Cost', 'Time', 'Notes'], rows)}
`;
}
