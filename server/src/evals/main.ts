// `pnpm eval [--injection | --chat] [--runs <n>] [--claude <model>]`: reads the cases in evals/ and writes the results to
// evals/results/<time>/.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { setModelClient } from '../openrouter.js';
import { runChatEvals } from './chatEvals.js';
import { claudeCliClient } from './claudeCli.js';
import { runEvals } from './run.js';

const { values } = parseArgs({
  options: {
    injection: { type: 'boolean' },
    chat: { type: 'boolean' },
    runs: { type: 'string' },
    claude: { type: 'string' },
  },
});
const runs = values.runs === undefined ? undefined : Number(values.runs);
if (runs !== undefined && !(Number.isInteger(runs) && runs > 0)) {
  throw new Error(`--runs must be a whole number above 0, not ${values.runs}`);
}

// The chat's tool calls go to OpenRouter only (chatTools() does not use another model client).
if (values.chat && values.claude)
  throw new Error('--chat runs on OpenRouter only, not with --claude');

// Through Claude Code on the subscription instead of OpenRouter (docs/evals.md).
if (values.claude) setModelClient(claudeCliClient(values.claude));

const casesDir = fileURLToPath(new URL('../../../evals/', import.meta.url));
// Colons are not allowed in Windows file names.
const outDir = join(
  casesDir,
  'results',
  new Date().toISOString().slice(0, 19).replaceAll(':', '-'),
);

if (values.chat) await runChatEvals(casesDir, outDir, runs);
else await runEvals(casesDir, outDir, { injectionOnly: values.injection, runs });
console.log(`Results: ${join(outDir, 'results.md')}`);
