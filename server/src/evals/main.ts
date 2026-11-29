// `pnpm eval`: reads the cases in evals/ and writes the results to evals/results/<time>/.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runEvals } from './run.js';

const casesDir = fileURLToPath(new URL('../../../evals/', import.meta.url));
// Colons are not allowed in Windows file names.
const outDir = join(
  casesDir,
  'results',
  new Date().toISOString().slice(0, 19).replaceAll(':', '-'),
);

await runEvals(casesDir, outDir);
console.log(`Results: ${join(outDir, 'results.md')}`);
