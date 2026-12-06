// `pnpm eval:record-chat <id> <framework> <need...>`: makes a report for the need on today's data
// and writes it with its recorded tool results to evals/chat/<id>.json (docs/evals.md).
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type OwnedReport, reportRequestSchema } from 'shared';
import { generateReport } from '../report.js';
import { runTool } from '../tools.js';
import { recordFixture } from './recordChat.js';
import { prepareRun } from './run.js';

const [id, framework, ...words] = process.argv.slice(2);
if (!id || !framework || words.length === 0) {
  throw new Error('Usage: pnpm eval:record-chat <id> <framework> <need...>');
}
const request = reportRequestSchema.parse({ need: words.join(' '), framework });

const dir = fileURLToPath(new URL('../../../evals/chat/', import.meta.url));
await prepareRun(dir);
const { report } = await generateReport(request);
const owned: OwnedReport = {
  id: randomUUID(),
  expiresAt: new Date(Date.now() + 100 * 86_400_000).toISOString(),
  shareId: null,
  owned: true,
  report,
  version: 1,
  versions: [{ version: 1, source: 'pipeline', createdAt: report.generatedAt }],
  olderFormat: false,
};
// The package tools read only public data: the context's user and report are not used.
const context = { userId: 'eval', reportId: null, versionSource: 'chat' } as const;
const fixture = await recordFixture(owned, (name, input) => runTool(name, input, context));
const file = join(dir, `${id}.json`);
writeFileSync(file, `${JSON.stringify(fixture, null, 2)}\n`);
console.log(`Recorded ${Object.keys(fixture.results).length} tool results: ${file}`);
