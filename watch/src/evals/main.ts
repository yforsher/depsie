// `pnpm eval --watch [--runs <n>]`: runs the watch cases in evals/watch.json and writes the results
// to evals/results/<time>/.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runWatchEvals } from './watchEvals.js';

const { values } = parseArgs({ options: { runs: { type: 'string' } } });
const runs = values.runs === undefined ? undefined : Number(values.runs);
if (runs !== undefined && !(Number.isInteger(runs) && runs > 0)) {
  throw new Error(`--runs must be a whole number above 0, not ${values.runs}`);
}

const casesDir = fileURLToPath(new URL('../../../evals/', import.meta.url));
// Colons are not allowed in Windows file names.
const outDir = join(
  casesDir,
  'results',
  new Date().toISOString().slice(0, 19).replaceAll(':', '-'),
);
await runWatchEvals(casesDir, outDir, runs);
console.log(`Results: ${join(outDir, 'results.md')}`);
