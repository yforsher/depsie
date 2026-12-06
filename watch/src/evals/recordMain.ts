// `pnpm eval:record-watch <id> --framework <f> --need <text> --keywords <text> [--changed]
// [--also <name>...] <name@version...>`: compares the package versions on today's data and writes the report with
// every recorded answer to evals/watch/<id>.json (docs/evals.md).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { prepareRun } from 'server/evals/run.js';
import { reportRequestSchema } from 'shared';
import { recordWatch } from './record.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    framework: { type: 'string' },
    need: { type: 'string' },
    keywords: { type: 'string' },
    changed: { type: 'boolean', default: false },
    also: { type: 'string', multiple: true, default: [] },
  },
});
const [id, ...packages] = positionals;
if (!id || packages.length === 0 || !values.keywords) {
  throw new Error(
    'Usage: pnpm eval:record-watch <id> --framework <f> --need <text> --keywords <text> [--changed] [--also <name>...] <name@version...>',
  );
}
const { need, framework } = reportRequestSchema.parse(values);

const dir = fileURLToPath(new URL('../../../evals/watch/', import.meta.url));
// The comparison records its usage: an in-memory database keeps it out of any real one.
await prepareRun(dir);
const fixture = await recordWatch({
  need,
  framework,
  packages,
  keywords: values.keywords,
  also: values.also,
  changed: values.changed,
  now: new Date(),
});
writeFileSync(join(dir, `${id}.json`), `${JSON.stringify(fixture, null, 2)}\n`);
console.log(`Recorded: ${join(dir, `${id}.json`)}`);
