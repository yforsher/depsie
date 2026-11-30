// `pnpm eval [--injection] [--runs <n>]`: reads the cases in evals/ and writes the results to
// evals/results/<time>/.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runEvals } from './run.js';

const { values } = parseArgs({
  options: { injection: { type: 'boolean' }, runs: { type: 'string' } },
});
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

await runEvals(casesDir, outDir, { injectionOnly: values.injection, runs });
console.log(`Results: ${join(outDir, 'results.md')}`);
