// `pnpm eval [options]`: the watch cases (--watch) run in watch/, since they need ADK; every other
// eval runs in server/. See docs/evals.md.
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const watch = args.includes('--watch');
const { status } = spawnSync(
  'pnpm',
  ['--filter', watch ? 'watch' : 'server', 'eval', ...args.filter((a) => a !== '--watch')],
  { stdio: 'inherit', shell: true },
);
process.exit(status ?? 1);
